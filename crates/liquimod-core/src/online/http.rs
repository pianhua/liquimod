use super::{Result, Source};
use reqwest::{header::LOCATION, redirect, Client, Response, StatusCode, Url};
use std::net::{IpAddr, Ipv4Addr};
use std::time::Duration;
use tokio::time::timeout;

const RELEASE_HOSTS: &[&str] = &[
    "api.github.com",
    "github.com",
    "release-assets.githubusercontent.com",
    "objects.githubusercontent.com",
    "github-releases.githubusercontent.com",
];

pub(super) fn hostname(url: &Url) -> Result<&str> {
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
        || url.fragment().is_some()
        || url.as_str().len() > 4096
    {
        return Err("请使用标准 HTTPS 地址，不能包含登录信息、片段或自定义端口".into());
    }
    let host = url.domain().ok_or("请使用公开域名，不能使用 IP 地址")?;
    if host.len() > 253
        || !host.contains('.')
        || host.split('.').any(|part| {
            part.is_empty()
                || part.len() > 63
                || part.starts_with('-')
                || part.ends_with('-')
                || !part.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
        })
        || [
            ".localhost",
            ".internal",
            ".local",
            ".lan",
            ".home.arpa",
            ".onion",
        ]
        .iter()
        .any(|s| host.ends_with(s))
    {
        return Err("请使用公开的 HTTPS 域名".into());
    }
    Ok(host)
}

fn public_v4(ip: Ipv4Addr) -> bool {
    !matches!(
        ip.octets(),
        [0 | 10 | 127, ..]
            | [100, 64..=127, ..]
            | [169, 254, ..]
            | [172, 16..=31, ..]
            | [192, 0, 0 | 2, _]
            | [192, 88, 99, _]
            | [192, 168, ..]
            | [198, 18 | 19, ..]
            | [198, 51, 100, _]
            | [203, 0, 113, _]
            | [224..=255, ..]
    )
}

fn allowed_address(host: &str, ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            // 仅对固定 GitHub 服务域名兼容本地 DNS 代理的基准测试地址段。
            public_v4(v4)
                || (matches!(v4.octets(), [198, 18 | 19, ..])
                    && (RELEASE_HOSTS.contains(&host) || host == "raw.githubusercontent.com"))
        }
        IpAddr::V6(v6) => {
            let [first, second, ..] = v6.segments();
            (0x2000..=0x3fff).contains(&first)
                && first != 0x2002
                && !(first == 0x2001 && (second <= 0x01ff || second == 0x0db8))
                && !(first == 0x3fff && second < 0x1000)
        }
    }
}

fn check_hop(source: &Source, initial: &str, url: &Url) -> Result<()> {
    let host = hostname(url)?;
    let allowed = match source {
        Source::Release => RELEASE_HOSTS.contains(&host),
        Source::Catalog(_) => {
            host == initial || (initial == "github.com" && RELEASE_HOSTS.contains(&host))
        }
    };
    if !allowed {
        return Err("下载地址跳转到了未经确认的域名，请使用文件的直接地址".into());
    }
    Ok(())
}

fn network_error(e: reqwest::Error) -> String {
    // 不将带查询参数的临时下载地址带入日志或界面。
    if e.is_timeout() {
        "连接或读取超时，请重试".into()
    } else if e.is_connect() {
        "无法建立安全连接，请检查网络和系统时间".into()
    } else {
        "网络传输中断，请重试".into()
    }
}

#[cfg(test)]
mod fixture;

async fn bound_client(host: &str) -> Result<Client> {
    #[cfg(test)]
    if let Ok(client) = fixture::CLIENT.try_with(Clone::clone) {
        return Ok(client);
    }
    let ips: Vec<_> = tokio::net::lookup_host((host, 443))
        .await
        .map_err(|_| "域名解析失败，请检查地址与网络")?
        .collect();
    if ips.is_empty() || ips.iter().any(|addr| !allowed_address(host, addr.ip())) {
        return Err("该域名解析到了本地或保留地址，请检查链接和 DNS 设置".into());
    }
    // 每次跳转都重新检查并固定地址，保留原主机名用于 TLS 证书验证。
    Client::builder()
        .user_agent(concat!("LiquiMod/", env!("CARGO_PKG_VERSION")))
        .https_only(true)
        .no_proxy()
        .resolve_to_addrs(host, &ips)
        .redirect(redirect::Policy::none())
        .connect_timeout(Duration::from_secs(12))
        .read_timeout(Duration::from_secs(30))
        .timeout(Duration::from_secs(3600))
        .build()
        .map_err(network_error)
}

async fn follow(mut url: Url, source: &Source) -> Result<Response> {
    let initial = hostname(&url)?.to_string();
    for _ in 0..=4 {
        check_hop(source, &initial, &url)?;
        let client = bound_client(hostname(&url)?).await?;
        let response = client
            .get(url.clone())
            .send()
            .await
            .map_err(network_error)?;
        match response.status() {
            StatusCode::OK => return Ok(response),
            StatusCode::FORBIDDEN | StatusCode::TOO_MANY_REQUESTS => {
                return Err("资源受限或访问过于频繁，请稍后再试".into());
            }
            status if status.is_redirection() => {
                url = response
                    .headers()
                    .get(LOCATION)
                    .and_then(|s| s.to_str().ok())
                    .and_then(|s| url.join(s).ok())
                    .ok_or("服务器返回了无效的跳转地址")?;
            }
            code => {
                return Err(format!(
                    "服务器返回 HTTP {}，请检查资源是否可用",
                    code.as_u16()
                ))
            }
        }
    }
    Err("地址跳转次数过多".into())
}

pub(super) async fn get(url: Url, source: &Source) -> Result<Response> {
    timeout(Duration::from_secs(40), follow(url, source))
        .await
        .map_err(|_| "请求超时，请检查网络后重试")?
}

pub(super) async fn document(url: Url, source: &Source, limit: usize) -> Result<Vec<u8>> {
    timeout(Duration::from_secs(30), async {
        let mut response = get(url, source).await?;
        let too_large = "目录或版本说明过大，已停止读取";
        if response
            .content_length()
            .is_some_and(|size| size > limit as u64)
        {
            return Err(too_large.into());
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(network_error)? {
            if chunk.len() > limit - bytes.len() {
                return Err(too_large.into());
            }
            bytes.extend_from_slice(&chunk);
        }
        Ok(bytes)
    })
    .await
    .map_err(|_| "获取列表超时，请稍后重试")?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_local_network_mixed_schemes_and_unconfirmed_redirects() {
        for s in [
            "http://mods.example/index",
            "https://127.1",
            "https://[::1]",
            "https://intranet",
            "https://test.localhost",
            "https://me@example.org/mod",
            "https://example.org:9443/mod",
            "https://x.example/#fragment",
        ] {
            assert!(hostname(&Url::parse(s).unwrap()).is_err(), "{s}");
        }
        for address in [
            "0.0.0.0",
            "172.17.42.1",
            "127.0.0.1",
            "169.254.169.254",
            "10.1.1.1",
            "192.168.1.100",
            "100.64.0.1",
            "198.18.0.1",
            "::ffff:10.0.0.1",
            "fd00::1",
            "::1",
            "fe80::1",
            "2001:db8::1",
            "ff02::1",
            "2002:dead::1",
        ] {
            assert!(
                !allowed_address("mods.example", address.parse().unwrap()),
                "{address}"
            );
        }
        for address in ["1.1.1.1", "2606:4700:4700::1111"] {
            assert!(allowed_address("mods.example", address.parse().unwrap()));
        }
        let remote = Url::parse("https://github.com.other.example/file.zip").unwrap();
        assert!(check_hop(&Source::Release, "github.com", &remote).is_err());
        assert!(check_hop(&Source::Catalog("zzz".into()), "mods.example", &remote).is_err());
        let signed =
            Url::parse("https://release-assets.githubusercontent.com/a?sig=signed").unwrap();
        assert!(check_hop(&Source::Release, "github.com", &signed).is_ok());
        assert!(check_hop(&Source::Catalog("zzz".into()), "mods.example", &signed).is_err());
    }
}
