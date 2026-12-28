//! 只在当前测试任务中信任一次性证书，生产程序不含本地解析或证书入口。
use super::*;
use crate::archive::preview::prepare_import;
use crate::online::{download, load_catalog, verify_download, CancellationToken};
use rcgen::generate_simple_self_signed;
use sha2::{Digest, Sha256};
use std::io::{Cursor, Write};
use std::sync::Arc;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio_rustls::{
    rustls::{pki_types::PrivatePkcs8KeyDer, ServerConfig},
    TlsAcceptor,
};
use zip::{write::SimpleFileOptions, ZipWriter};

tokio::task_local! { pub(super) static CLIENT: Client; }

fn sample_archive() -> Vec<u8> {
    let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
    zip.start_file("body.ini", SimpleFileOptions::default())
        .unwrap();
    zip.write_all(b"[TextureOverrideBody]\nhash = aabbccdd\n")
        .unwrap();
    zip.finish().unwrap().into_inner()
}

#[tokio::test]
async fn https_catalog_to_verified_archive_and_offline_import_preview() {
    const HOST: &str = "catalog.example";
    let cert = generate_simple_self_signed(vec![HOST.into()]).unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let client = Client::builder()
        .no_proxy()
        .https_only(true)
        .redirect(redirect::Policy::none())
        .resolve(HOST, listener.local_addr().unwrap())
        .add_root_certificate(reqwest::Certificate::from_der(cert.cert.der()).unwrap())
        .timeout(Duration::from_secs(6))
        .build()
        .unwrap();
    // 仅为一次性回环测试服务复用 reqwest 的 TLS 实现，不改变应用的默认 TLS 配置。
    #[expect(
        deprecated,
        reason = "测试服务跟随 reqwest 0.12 的 ring 提供程序，升级时一并替换"
    )]
    let provider = tokio_rustls::rustls::crypto::ring::default_provider();
    let config = ServerConfig::builder_with_provider(Arc::new(provider))
        .with_safe_default_protocol_versions()
        .unwrap()
        .with_no_client_auth()
        .with_single_cert(
            vec![cert.cert.der().clone()],
            PrivatePkcs8KeyDer::from(cert.signing_key.serialize_der()).into(),
        )
        .unwrap();
    let tls = TlsAcceptor::from(Arc::new(config));
    let archive = sample_archive();
    let index = serde_json::json!({
        "format":"liquimod.catalog", "version":1, "game":"zzz", "title":"静态目录",
        "items":[{"title":"测试衣装","filename":"Anby-summer.zip","url":"files/test.zip",
            "sha256":format!("{:x}", Sha256::digest(&archive)),"bytes":archive.len()}]
    })
    .to_string();
    let service = tokio::spawn(async move {
        for (path, body) in [
            ("/data/catalog.json", Some(index.as_bytes())),
            ("/data/files/test.zip", None),
            ("/bundle.zip", Some(archive.as_slice())),
        ] {
            let (socket, _) = listener.accept().await.unwrap();
            let mut stream = tls.accept(socket).await.unwrap();
            let mut request = vec![0u8; 4096];
            let size = stream.read(&mut request).await.unwrap();
            let request = String::from_utf8_lossy(&request[..size]);
            assert!(request.starts_with(&format!("GET {path} ")));
            if let Some(data) = body {
                let response = format!(
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    data.len()
                );
                stream.write_all(response.as_bytes()).await.unwrap();
                stream.write_all(data).await.unwrap();
            } else {
                stream.write_all(b"HTTP/1.1 302 Found\r\nLocation: /bundle.zip\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await.unwrap();
            }
            stream.shutdown().await.unwrap();
        }
    });
    CLIENT
        .scope(client, async {
            let root = tempfile::tempdir().unwrap();
            let data = load_catalog("https://catalog.example/data/catalog.json", "zzz")
                .await
                .unwrap();
            let offer = &data.items[0].file;
            let result = download(root.path(), offer, CancellationToken::new(), |_| {})
                .await
                .unwrap();
            assert!(!result.cached);
            let path = verify_download(root.path(), offer).await.unwrap();
            assert_eq!(result.path, path);
            let (_, preview) =
                prepare_import(&path, None, vec![], Some(crate::games::adapter("zzz")))
                    .unwrap()
                    .unwrap();
            assert_eq!(preview.candidates[0].target, "Anby");
            assert!(!root.path().join("Library").exists());
        })
        .await;
    service.await.unwrap();
}
