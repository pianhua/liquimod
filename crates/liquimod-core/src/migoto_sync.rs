//! 各游戏 3Dmigoto 核心套件的工作区初始化、下载、签名校验与版本同步。

use crate::error::{LiquiModError, Result};
use base64::Engine;
use futures_util::StreamExt;
use p384::ecdsa::{signature::hazmat::PrehashVerifier, Signature, VerifyingKey};
use p384::pkcs8::DecodePublicKey;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::time::Duration;

/// 默认内置的标准 d3dx.ini 模板文本
pub const EMBEDDED_D3DX_INI_TEMPLATE_GIMI: &str = r#"; 3Dmigoto for Genshin Impact (GIMI) Configuration File
; Managed by LiquiMod

[Loader]
target = GenshinImpact.exe
loader = XXMI Launcher.exe
module = d3d11.dll
require_admin = false
delay = 0

[Hunting]
hunting = 0
marking_actions = clipboard

[Logging]
calls = 0
debug = 0
show_warnings = 0

[Rendering]
track_texture_updates = 0
track_region_hashes = 0
track_implicit_index_buffers = 1
allow_buffer_resize = 1

[System]
dll_initialization_delay = 0

[Constants]
; Global constants for mod variables

[Include]
include = Core\GIMI\main.ini
include_recursive = Mods
exclude_recursive = DISABLED*
"#;

fn embedded_template(core: PackageKind) -> Result<String> {
    let target = match core {
        PackageKind::Srmi => return Ok(EMBEDDED_D3DX_INI_TEMPLATE.to_owned()),
        PackageKind::Gimi => return Ok(EMBEDDED_D3DX_INI_TEMPLATE_GIMI.to_owned()),
        PackageKind::Zzmi => "ZenlessZoneZero.exe",
        PackageKind::Wwmi => "Client-Win64-Shipping.exe",
        PackageKind::Xxmi => return Err(std::io::Error::other("XXMI 不能单独作为游戏核心").into()),
    };
    // 工作区占位文件仅用于初次配置。启动前用验签后的上游配置替换。
    Ok(format!(
        "; Managed by LiquiMod\r\n[Loader]\r\ntarget = {target}\r\n\r\n[Include]\r\ninclude = {}\r\ninclude_recursive = Mods\r\nexclude_recursive = DISABLED*\r\n",
        core.core_include().expect("game core")
    ))
}

pub const EMBEDDED_D3DX_INI_TEMPLATE: &str = r#"; 3Dmigoto for Honkai: Star Rail (SRMI) Configuration File
; Managed by LiquiMod

[Loader]
target = StarRail.exe
loader = XXMI Launcher.exe
module = d3d11.dll
require_admin = false
delay = 0

[Hunting]
hunting = 0
marking_actions = clipboard

[Logging]
calls = 0
debug = 0
show_warnings = 0

[Rendering]
track_texture_updates = 0
track_region_hashes = 0
track_implicit_index_buffers = 1
allow_buffer_resize = 1

[System]
dll_initialization_delay = 0

[Constants]
; Global constants for mod variables

[Include]
include = Core\SRMI\main.ini
include_recursive = Mods
exclude_recursive = DISABLED*
"#;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MigotoReleaseInfo {
    pub tag_name: String,
    pub name: String,
    pub body: String,
    pub published_at: Option<String>,
    pub download_url: Option<String>,
    pub asset_name: Option<String>,
    pub size_bytes: Option<u64>,
    #[serde(default)]
    pub package: String,
    #[serde(default)]
    pub signature: Option<String>,
    #[serde(default)]
    pub manifest_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MigotoDownloadProgress {
    pub stage: String, // "downloading" | "extracting" | "completed" | "failed"
    pub percent: f32,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub message: String,
}

/// 获取 LiquiMod 默认的内置/托管 3DMigoto 目录路径。
/// 当前版本始终落在可执行文件旁边，避免回到 `%APPDATA%`/C 盘。
pub fn default_managed_migoto_dir() -> PathBuf {
    std::env::current_exe()
        .ok()
        .and_then(|path| path.parent().map(Path::to_path_buf))
        .unwrap_or_else(|| PathBuf::from("."))
        .join("3DMigoto")
}

/// 在指定的目标目录下初始化崩坏：星穹铁道 (SRMI) 3Dmigoto 工作区
pub fn init_migoto_workspace(target_dir: &Path) -> Result<PathBuf> {
    init_migoto_workspace_for(target_dir, "SRMI")
}

/// 按游戏核心套件初始化 3Dmigoto 工作区占位配置
pub fn init_migoto_workspace_for(target_dir: &Path, core_package: &str) -> Result<PathBuf> {
    let core = PackageKind::game_core(core_package)?;
    if !target_dir.exists() {
        std::fs::create_dir_all(target_dir)?;
    }

    let mods_dir = target_dir.join("Mods");
    if !mods_dir.exists() {
        std::fs::create_dir_all(&mods_dir)?;
    }

    let shader_fixes_dir = target_dir.join("ShaderFixes");
    if !shader_fixes_dir.exists() {
        std::fs::create_dir_all(&shader_fixes_dir)?;
    }

    let ini_path = target_dir.join("d3dx.ini");
    if !ini_path.exists() {
        std::fs::write(&ini_path, embedded_template(core)?)?;
    }

    Ok(ini_path)
}

/// 检查目标目录是否已经是合法的 3Dmigoto 工作区
pub fn is_migoto_workspace(target_dir: &Path) -> bool {
    if !target_dir.is_dir() {
        return false;
    }
    target_dir.join("d3dx.ini").is_file()
}

pub const XXMI_PUBLIC_KEY: &str =
    "MHYwEAYHKoZIzj0CAQYFK4EEACIDYgAEYac352uRGKZh6LOwK0fVDW/TpyECEfnRtUp+bP2PJPP63SWOkJ3a/d9pAnPfYezRVJ1hWjZtpRTT8HEAN/b4mWpJvqO43SAEV/1Q6vz9Rk/VvRV3jZ6B/tmqVnIeHKEb";

/// GIMI-Package 官方 Release 的独立 ECDSA P-384 验签公钥。
pub const GIMI_PUBLIC_KEY: &str =
    "MHYwEAYHKoZIzj0CAQYFK4EEACIDYgAET5SWORxEdlJ3RXWIFiuwMX6oyZedz+DgaxtsbpWyxNQJDgIDj4uKLLJlvhRNpnkFEuQntgJKzJs0SpASBEguPOTE7VSnmp+x5uyDmsQsWzsRSAZip++a02jqR/K2j18H";

/// ZZMI-Package 的独立签名密钥，来自上游 XXMI-Launcher 的 ZZMI 包定义。
pub const ZZMI_PUBLIC_KEY: &str = "MHYwEAYHKoZIzj0CAQYFK4EEACIDYgAEb11GjbKQS6SmRe8TcIc5VMu5Ob3moo5v2YeD+s53xEe4bVPGcToUNLu3Jgqo0OwWZ4RsNy1nR0HId6pR09HedyEMifxebsyPT3T5PH82QozEXHQlTDySklWUfGItoOdf";

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "UPPERCASE")]
pub enum PackageKind {
    Srmi,
    Xxmi,
    Gimi,
    Zzmi,
    Wwmi,
}

impl PackageKind {
    pub fn name(self) -> &'static str {
        match self {
            Self::Srmi => "SRMI",
            Self::Xxmi => "XXMI",
            Self::Gimi => "GIMI",
            Self::Zzmi => "ZZMI",
            Self::Wwmi => "WWMI",
        }
    }

    pub fn from_name(name: &str) -> Option<Self> {
        [Self::Srmi, Self::Gimi, Self::Zzmi, Self::Wwmi, Self::Xxmi]
            .into_iter()
            .find(|item| name.eq_ignore_ascii_case(item.name()))
    }

    pub fn game_core(name: &str) -> Result<Self> {
        Self::from_name(name)
            .filter(|kind| *kind != Self::Xxmi)
            .ok_or_else(|| {
                LiquiModError::Io(std::io::Error::other(
                    "未知的游戏核心，不能使用其他游戏的组件代替",
                ))
            })
    }

    fn public_key(self) -> &'static str {
        match self {
            Self::Gimi => GIMI_PUBLIC_KEY,
            Self::Zzmi => ZZMI_PUBLIC_KEY,
            Self::Srmi | Self::Wwmi | Self::Xxmi => XXMI_PUBLIC_KEY,
        }
    }

    pub fn core_include(self) -> Option<&'static str> {
        match self {
            Self::Srmi => Some(r"Core\SRMI\main.ini"),
            Self::Gimi => Some(r"Core\GIMI\main.ini"),
            Self::Zzmi => Some(r"Core\ZZMI\main.ini"),
            Self::Wwmi => Some(r"Core\WWMI\WuWa-Model-Importer.ini"),
            Self::Xxmi => None,
        }
    }

    fn required_files(self) -> Vec<&'static str> {
        match self.core_include() {
            Some(entry) => vec!["Manifest.json", "d3dx.ini", entry],
            None => vec![
                "Manifest.json",
                "3dmloader.dll",
                "d3d11.dll",
                "d3dcompiler_47.dll",
            ],
        }
    }

    fn source(self) -> (&'static str, &'static str, &'static str) {
        match self {
            Self::Srmi => ("SpectrumQT", "SRMI-Package", "SRMI-TEST-PACKAGE-v"),
            Self::Gimi => ("SilentNightSound", "GIMI-Package", "GIMI-PACKAGE-v"),
            Self::Zzmi => ("leotorrez", "ZZMI-Package", "ZZMI-PACKAGE-v"),
            Self::Wwmi => ("SpectrumQT", "WWMI-Package", "WWMI-PACKAGE-v"),
            Self::Xxmi => ("SpectrumQT", "XXMI-Libs-Package", "XXMI-PACKAGE-v"),
        }
    }

    pub async fn check_latest(
        self,
        github_token: Option<&str>,
        mirror_url: Option<&str>,
    ) -> Result<MigotoReleaseInfo> {
        let (owner, repo, asset_prefix) = self.source();
        fetch_latest_package_release(
            self.name(),
            owner,
            repo,
            asset_prefix,
            github_token,
            mirror_url,
        )
        .await
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct PackageStatus {
    pub package: PackageKind,
    pub installed_version: Option<String>,
    pub package_dir: String,
    pub ready: bool,
    pub missing_files: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct RuntimePaths {
    pub data_root: PathBuf,
    pub runtime_root: PathBuf,
    pub injector_dll: PathBuf,
    pub d3d11_dll: PathBuf,
    pub d3dcompiler_dll: PathBuf,
    pub nvapi_dll: PathBuf,
    pub d3dx_ini: PathBuf,
    pub mods_dir: PathBuf,
}

fn package_dir(data_root: &Path, package: PackageKind) -> PathBuf {
    data_root.join("Packages").join(package.name())
}

pub fn package_file(data_root: &Path, package: PackageKind, name: &str) -> PathBuf {
    package_dir(data_root, package).join(name)
}

pub fn runtime_paths(data_root: &Path) -> RuntimePaths {
    let runtime_root = data_root.join("3DMigoto");
    RuntimePaths {
        data_root: data_root.to_path_buf(),
        runtime_root: runtime_root.clone(),
        injector_dll: package_file(data_root, PackageKind::Xxmi, "3dmloader.dll"),
        d3d11_dll: runtime_root.join("d3d11.dll"),
        d3dcompiler_dll: runtime_root.join("d3dcompiler_47.dll"),
        nvapi_dll: runtime_root.join("nvapi64.dll"),
        d3dx_ini: runtime_root.join("d3dx.ini"),
        mods_dir: runtime_root.join("Mods"),
    }
}

pub fn package_statuses(data_root: &Path) -> Vec<PackageStatus> {
    package_statuses_for(data_root, "SRMI")
}

/// 当前游戏所需的核心套件与 XXMI 注入器状态。
pub fn package_statuses_for(data_root: &Path, core_package: &str) -> Vec<PackageStatus> {
    let Ok(core) = PackageKind::game_core(core_package) else {
        return Vec::new();
    };
    vec![
        package_status(data_root, core),
        package_status(data_root, PackageKind::Xxmi),
    ]
}

pub fn package_status(data_root: &Path, package: PackageKind) -> PackageStatus {
    let dir = package_dir(data_root, package);
    let mut missing_files = Vec::new();
    for file in package.required_files() {
        if !dir.join(file).is_file() {
            missing_files.push(file.to_string());
        }
    }
    let installed_version = read_manifest_version(&dir.join("Manifest.json"));
    PackageStatus {
        package,
        installed_version,
        package_dir: dir.display().to_string(),
        ready: missing_files.is_empty(),
        missing_files,
    }
}

/// 将随程序分发的标准核心包补入当前便携数据根。
///
/// 发行包可能把核心放在 exe 旁的 `Packages`，也可能由 Tauri 放在
/// `resources/Packages`。只在目标包不完整时复制，且通过与官方安装相同的
/// 结构/签名校验后再原子替换，绝不覆盖已经完整的用户更新版本。
pub fn seed_bundled_packages(data_root: &Path) -> Result<usize> {
    seed_packages(
        data_root,
        &[PackageKind::Srmi, PackageKind::Xxmi, PackageKind::Gimi],
    )
}

/// 只复制本次选定的游戏所需的内置套件。新游戏核心由用户确认并验签安装。
pub fn seed_bundled_packages_for(data_root: &Path, core: &str) -> Result<usize> {
    let package = PackageKind::game_core(core)?;
    if matches!(package, PackageKind::Zzmi | PackageKind::Wwmi) {
        return seed_packages(data_root, &[PackageKind::Xxmi]);
    }
    seed_packages(data_root, &[package, PackageKind::Xxmi])
}

fn seed_packages(data_root: &Path, packages: &[PackageKind]) -> Result<usize> {
    let mut source_roots = vec![data_root.join("Packages")];
    if let Some(exe_parent) = std::env::current_exe()
        .ok()
        .and_then(|path| path.parent().map(Path::to_path_buf))
    {
        source_roots.push(exe_parent.join("Packages"));
        source_roots.push(exe_parent.join("resources").join("Packages"));
    }

    let mut seeded = 0;
    for &package in packages {
        if package_status(data_root, package).ready {
            continue;
        }

        let target = package_dir(data_root, package);
        let source = source_roots
            .iter()
            .map(|root| root.join(package.name()))
            .find(|candidate| {
                if !candidate.is_dir() || same_path(candidate, &target) {
                    return false;
                }
                verify_package_layout(candidate, package).is_ok()
            });
        let Some(source) = source else {
            continue;
        };

        let temp = package_staging(data_root, package)?;
        copy_directory_contents(&source, temp.path(), &[])?;
        verify_package_layout(temp.path(), package)?;
        replace_managed_directory(temp.path(), &target)?;
        seeded += 1;
    }
    Ok(seeded)
}

fn same_path(left: &Path, right: &Path) -> bool {
    match (left.canonicalize(), right.canonicalize()) {
        (Ok(left), Ok(right)) => left == right,
        _ => left == right,
    }
}

fn read_manifest_version(path: &Path) -> Option<String> {
    let data = std::fs::read_to_string(path).ok()?;
    serde_json::from_str::<serde_json::Value>(&data).ok()?["version"]
        .as_str()
        .map(str::to_string)
}

fn github_api_url(owner: &str, repo: &str, mirror_url: Option<&str>) -> String {
    let original = format!("https://api.github.com/repos/{owner}/{repo}/releases/latest");
    mirror_url
        .filter(|value| !value.trim().is_empty())
        .map(|mirror| format!("{}/{}", mirror.trim_end_matches('/'), original))
        .unwrap_or(original)
}

fn mirrored_download_url(url: &str, mirror_url: Option<&str>) -> String {
    mirror_url
        .filter(|value| !value.trim().is_empty())
        .map(|mirror| format!("{}/{}", mirror.trim_end_matches('/'), url))
        .unwrap_or_else(|| url.to_string())
}

/// 官方套件 zip 下载上限（与解压总配额一致，防止无界内存累积）。
const MAX_PACKAGE_DOWNLOAD_BYTES: u64 = 512 * 1024 * 1024;
/// Manifest.json 下载上限。
const MAX_MANIFEST_DOWNLOAD_BYTES: u64 = 8 * 1024 * 1024;

/// 仅向 GitHub 官方 HTTPS 主机附加个人访问令牌；镜像或第三方域名绝不接收 Token。
fn is_trusted_github_url(url: &str) -> bool {
    reqwest::Url::parse(url).ok().is_some_and(|parsed| {
        parsed.scheme() == "https"
            && parsed.host_str().is_some_and(|host| {
                matches!(
                    host.to_ascii_lowercase().as_str(),
                    "api.github.com"
                        | "github.com"
                        | "objects.githubusercontent.com"
                        | "raw.githubusercontent.com"
                        | "codeload.github.com"
                )
            })
    })
}

fn github_authorization_header(url: &str, token: Option<&str>) -> Option<String> {
    let token = token?.trim();
    if token.is_empty() || !is_trusted_github_url(url) {
        return None;
    }
    Some(format!("token {token}"))
}

fn release_signature(body: &str) -> Option<String> {
    let marker = body.find("## Signature")?;
    body[marker..]
        .lines()
        .skip(1)
        .map(str::trim)
        .find_map(|line| {
            let value = line.strip_prefix('-')?.trim();
            if value.is_empty() {
                None
            } else if base64::engine::general_purpose::STANDARD
                .decode(value)
                .is_ok()
            {
                Some(value.to_string())
            } else {
                None
            }
        })
}

/// GitHub 的基础限流给出 UTC 重置时间，次级限流可能只给出等待秒数。
/// 保留手动重试，服务器给出的两个时间同时生效时以较晚的一个为准。
fn github_failure_hint(
    status: reqwest::StatusCode,
    headers: &reqwest::header::HeaderMap,
    now: u64,
) -> String {
    use reqwest::StatusCode;
    if !matches!(
        status,
        StatusCode::FORBIDDEN | StatusCode::TOO_MANY_REQUESTS
    ) {
        return String::new();
    }
    let number = |key: &str| headers.get(key)?.to_str().ok()?.parse::<u64>().ok();
    let exhausted = number("x-ratelimit-remaining") == Some(0);
    let retry = number("retry-after");
    if !exhausted && retry.is_none() && status == StatusCode::FORBIDDEN {
        return "，访问被拒绝。请检查网络和连接设置。".into();
    }
    let reset = if exhausted {
        number("x-ratelimit-reset").and_then(|time| time.checked_sub(now))
    } else {
        None
    };
    let delay = match retry.max(reset) {
        Some(seconds @ 1..=60) => format!("{seconds} 秒"),
        Some(seconds @ 61..=86_400) => format!("{} 分钟", seconds.div_ceil(60)),
        _ => return "，已达到 GitHub 请求上限，请稍后重新检查。".into(),
    };
    format!("，已达到 GitHub 请求上限，请等待 {delay} 后重新检查。")
}

async fn fetch_latest_package_release(
    package: &str,
    owner: &str,
    repo: &str,
    asset_prefix: &str,
    github_token: Option<&str>,
    mirror_url: Option<&str>,
) -> Result<MigotoReleaseInfo> {
    let client = reqwest::Client::builder()
        .user_agent("LiquiMod-XXMI-Compatible")
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| LiquiModError::Io(std::io::Error::other(e.to_string())))?;
    let request_url = github_api_url(owner, repo, mirror_url);
    let mut request = client
        .get(&request_url)
        .header(reqwest::header::ACCEPT, "application/vnd.github+json");
    if let Some(header) = github_authorization_header(&request_url, github_token) {
        request = request.header("Authorization", header);
    }
    let response = request.send().await.map_err(|e| {
        LiquiModError::Io(std::io::Error::other(format!(
            "检查 {package} 官方套件更新失败：{e}"
        )))
    })?;
    if !response.status().is_success() {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs();
        let hint = github_failure_hint(response.status(), response.headers(), now);
        return Err(LiquiModError::Io(std::io::Error::other(format!(
            "{package} GitHub API 返回状态码：{}{hint}",
            response.status()
        ))));
    }
    let json = response.json::<serde_json::Value>().await.map_err(|e| {
        LiquiModError::Io(std::io::Error::other(format!(
            "解析 {package} Release 信息失败：{e}"
        )))
    })?;
    let tag_name = json["tag_name"].as_str().unwrap_or_default().to_string();
    if !crate::paths::is_valid_segment(&tag_name)
        || tag_name.len() > 96
        || !tag_name
            .bytes()
            .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, b'.' | b'-' | b'_' | b'+'))
    {
        return Err(std::io::Error::other("上游版本号无效，请重新检查组件更新。").into());
    }
    let version = tag_name.trim_start_matches('v');
    let asset_name = format!("{asset_prefix}{version}.zip");
    let Some(assets) = json["assets"].as_array() else {
        return Err(LiquiModError::Io(std::io::Error::other(format!(
            "{package} Release 没有安装包资产"
        ))));
    };
    let Some(asset) = assets
        .iter()
        .find(|asset| asset["name"].as_str() == Some(&asset_name))
    else {
        return Err(LiquiModError::Io(std::io::Error::other(format!(
            "{package} Release 缺少官方资产 {asset_name}"
        ))));
    };
    let download_url = asset["browser_download_url"].as_str().map(str::to_string);
    let manifest_url = assets
        .iter()
        .find(|asset| asset["name"].as_str() == Some("Manifest.json"))
        .and_then(|asset| asset["browser_download_url"].as_str())
        .map(str::to_string);
    let base = format!("https://github.com/{owner}/{repo}/releases/download/{tag_name}/");
    if !download_url
        .as_deref()
        .is_some_and(|url| url.eq_ignore_ascii_case(&format!("{base}{asset_name}")))
        || manifest_url
            .as_deref()
            .is_some_and(|url| !url.eq_ignore_ascii_case(&format!("{base}Manifest.json")))
    {
        return Err(std::io::Error::other(format!(
            "{package} 下载地址与上游发布仓库或版本不匹配。"
        ))
        .into());
    }
    Ok(MigotoReleaseInfo {
        tag_name,
        name: json["name"].as_str().unwrap_or_default().to_string(),
        body: json["body"].as_str().unwrap_or_default().to_string(),
        published_at: json["published_at"].as_str().map(str::to_string),
        download_url,
        asset_name: Some(asset_name),
        size_bytes: asset["size"].as_u64(),
        package: package.to_string(),
        signature: release_signature(json["body"].as_str().unwrap_or_default()),
        manifest_url,
    })
}

fn verify_official_signature_with_key(
    public_key_b64: &str,
    signature: Option<&str>,
    data: &[u8],
) -> Result<()> {
    let signature = signature.ok_or_else(|| {
        LiquiModError::Io(std::io::Error::other(
            "官方 Release 没有签名，已拒绝安装未验证的核心套件",
        ))
    })?;
    let public_key = base64::engine::general_purpose::STANDARD
        .decode(public_key_b64)
        .map_err(|e| LiquiModError::Io(std::io::Error::other(e.to_string())))?;
    let signature = base64::engine::general_purpose::STANDARD
        .decode(signature)
        .map_err(|e| LiquiModError::Io(std::io::Error::other(e.to_string())))?;
    let key = VerifyingKey::from_public_key_der(&public_key)
        .map_err(|e| LiquiModError::Io(std::io::Error::other(e.to_string())))?;
    let signature = Signature::from_der(&signature)
        .map_err(|e| LiquiModError::Io(std::io::Error::other(e.to_string())))?;
    key.verify_prehash(&Sha256::digest(data), &signature)
        .map_err(|_| {
            LiquiModError::Io(std::io::Error::other(
                "官方核心套件签名校验失败，已拒绝安装",
            ))
        })
}

fn verify_official_signature(signature: Option<&str>, data: &[u8]) -> Result<()> {
    verify_official_signature_with_key(XXMI_PUBLIC_KEY, signature, data)
}

fn verify_package_signature(
    package: PackageKind,
    signature: Option<&str>,
    data: &[u8],
) -> Result<()> {
    verify_official_signature_with_key(package.public_key(), signature, data)
}

pub async fn check_latest_srmi_release(
    github_token: Option<&str>,
    mirror_url: Option<&str>,
) -> Result<MigotoReleaseInfo> {
    PackageKind::Srmi
        .check_latest(github_token, mirror_url)
        .await
}

pub async fn check_latest_gimi_release(
    github_token: Option<&str>,
    mirror_url: Option<&str>,
) -> Result<MigotoReleaseInfo> {
    PackageKind::Gimi
        .check_latest(github_token, mirror_url)
        .await
}

pub async fn check_latest_xxmi_release(
    github_token: Option<&str>,
    mirror_url: Option<&str>,
) -> Result<MigotoReleaseInfo> {
    PackageKind::Xxmi
        .check_latest(github_token, mirror_url)
        .await
}

/// 流式下载并一键解压安装 3DMigoto Release 套件到目标目录
pub async fn download_and_install_migoto(
    download_url: &str,
    target_dir: &Path,
    mirror_url: Option<&str>,
    github_token: Option<&str>,
    progress_tx: Option<tokio::sync::mpsc::Sender<MigotoDownloadProgress>>,
) -> Result<()> {
    std::fs::create_dir_all(target_dir)?;

    let final_url = if let Some(mirror) = mirror_url {
        let clean = mirror.trim_end_matches('/');
        if download_url.starts_with("http") {
            format!("{}/{}", clean, download_url)
        } else {
            download_url.to_string()
        }
    } else {
        download_url.to_string()
    };

    let client = reqwest::Client::builder()
        .user_agent("LiquiMod-Client")
        .timeout(std::time::Duration::from_secs(60))
        .build()
        .map_err(|e| LiquiModError::Io(std::io::Error::other(e.to_string())))?;

    let mut req = client.get(&final_url);
    if let Some(header) = github_authorization_header(&final_url, github_token) {
        req = req.header("Authorization", header);
    }

    if let Some(tx) = &progress_tx {
        let _ = tx
            .send(MigotoDownloadProgress {
                stage: "downloading".to_string(),
                percent: 0.0,
                downloaded_bytes: 0,
                total_bytes: None,
                message: "正在连接下载 3DMigoto 核心安装包...".to_string(),
            })
            .await;
    }

    let res = req.send().await.map_err(|e| {
        LiquiModError::Io(std::io::Error::other(format!(
            "连接 3DMigoto 安装包下载失败: {}",
            e
        )))
    })?;

    if !res.status().is_success() {
        return Err(LiquiModError::Io(std::io::Error::other(format!(
            "下载失败，HTTP 状态码: {}",
            res.status()
        ))));
    }

    let total_bytes = res.content_length();
    if total_bytes.is_some_and(|total| total > MAX_PACKAGE_DOWNLOAD_BYTES) {
        return Err(LiquiModError::Io(std::io::Error::other(format!(
            "下载 3DMigoto 安装包超过安全大小上限（{} MB），已中止",
            MAX_PACKAGE_DOWNLOAD_BYTES / 1024 / 1024
        ))));
    }
    let mut downloaded_bytes: u64 = 0;
    let mut stream = res.bytes_stream();
    let mut zip_bytes = Vec::new();

    while let Some(chunk) = stream.next().await {
        let chunk = chunk
            .map_err(|e| LiquiModError::Io(std::io::Error::other(format!("下载流中断: {}", e))))?;
        downloaded_bytes = downloaded_bytes.saturating_add(chunk.len() as u64);
        if downloaded_bytes > MAX_PACKAGE_DOWNLOAD_BYTES {
            return Err(LiquiModError::Io(std::io::Error::other(format!(
                "下载 3DMigoto 安装包超过安全大小上限（{} MB），已中止",
                MAX_PACKAGE_DOWNLOAD_BYTES / 1024 / 1024
            ))));
        }
        zip_bytes.extend_from_slice(&chunk);

        if let Some(tx) = &progress_tx {
            let percent = if let Some(tot) = total_bytes {
                if tot > 0 {
                    (downloaded_bytes as f32 / tot as f32) * 100.0
                } else {
                    50.0
                }
            } else {
                50.0
            };
            let _ = tx
                .send(MigotoDownloadProgress {
                    stage: "downloading".to_string(),
                    percent: percent.min(99.0),
                    downloaded_bytes,
                    total_bytes,
                    message: format!(
                        "正在下载: {} / {}",
                        format_bytes(downloaded_bytes),
                        total_bytes
                            .map(format_bytes)
                            .unwrap_or_else(|| "未知".into())
                    ),
                })
                .await;
        }
    }

    // 下载完成，开始解压与部署
    if let Some(tx) = &progress_tx {
        let _ = tx
            .send(MigotoDownloadProgress {
                stage: "extracting".to_string(),
                percent: 99.0,
                downloaded_bytes,
                total_bytes,
                message: "正在解压并覆写 3DMigoto 核心套件...".to_string(),
            })
            .await;
    }

    let target_buf = target_dir.to_path_buf();
    tokio::task::spawn_blocking(move || extract_migoto_zip_to_dir(&zip_bytes, &target_buf))
        .await
        .map_err(|e| LiquiModError::Io(std::io::Error::other(format!("解压任务失败: {}", e))))??;

    if let Some(tx) = &progress_tx {
        let _ = tx
            .send(MigotoDownloadProgress {
                stage: "completed".to_string(),
                percent: 100.0,
                downloaded_bytes,
                total_bytes,
                message: "3DMigoto 核心套件已成功安装/更新！".to_string(),
            })
            .await;
    }

    Ok(())
}

/// 将 3DMigoto 的 zip 字节解压到指定目标目录，智能识别并脱掉顶层根目录包装
fn extract_migoto_zip_to_dir(zip_bytes: &[u8], target_dir: &Path) -> Result<()> {
    let reader = std::io::Cursor::new(zip_bytes);
    let mut archive = zip::ZipArchive::new(reader).map_err(|e| {
        LiquiModError::Io(std::io::Error::other(format!("无法解析 ZIP 压缩包: {}", e)))
    })?;

    // 1. 探测是否存在公共顶级包装目录（如 "SRMI-PACKAGE-v2.4.2/"）
    let mut common_prefix = None;
    let file_count = archive.len();
    if file_count > 0 {
        if let Ok(first_entry) = archive.by_index(0) {
            let name = first_entry
                .name()
                .map_err(|e| {
                    LiquiModError::Io(std::io::Error::other(format!(
                        "读取压缩包条目名称失败: {}",
                        e
                    )))
                })?
                .replace('\\', "/");
            if let Some((top, _)) = name.split_once('/') {
                common_prefix = Some(format!("{}/", top));
            }
        }
        // 校验是否所有文件都以该前缀开头
        if let Some(prefix) = &common_prefix {
            let all_match = (0..file_count).all(|i| {
                if let Ok(e) = archive.by_index(i) {
                    let n = e.name().ok().map(|n| n.replace('\\', "/"));
                    n.is_some_and(|n| n.starts_with(prefix))
                } else {
                    false
                }
            });
            if !all_match {
                common_prefix = None;
            }
        }
    }

    const MAX_FILE_COUNT: usize = 10_000;
    const MAX_TOTAL_DECOMPRESSED_BYTES: u64 = 512 * 1024 * 1024; // 512 MB
    const MAX_SINGLE_FILE_BYTES: u64 = 200 * 1024 * 1024; // 200 MB

    if file_count > MAX_FILE_COUNT {
        return Err(LiquiModError::Io(std::io::Error::other(format!(
            "压缩包文件数量 ({}) 超出安全上限 ({})",
            file_count, MAX_FILE_COUNT
        ))));
    }

    let mut total_decompressed: u64 = 0;

    // 2. 解压每个文件
    for i in 0..file_count {
        let mut entry = archive.by_index(i).map_err(|e| {
            LiquiModError::Io(std::io::Error::other(format!("读取压缩包条目失败: {}", e)))
        })?;

        let raw_name = entry
            .name()
            .map_err(|e| {
                LiquiModError::Io(std::io::Error::other(format!(
                    "读取压缩包条目名称失败: {}",
                    e
                )))
            })?
            .replace('\\', "/");
        let rel_name = if let Some(prefix) = &common_prefix {
            raw_name.strip_prefix(prefix).unwrap_or(&raw_name)
        } else {
            &raw_name
        };

        if rel_name.trim().is_empty() {
            continue;
        }

        // 安全防御 (LM-P1-002): 严禁绝对路径、盘符、UNC 与 ParentDir 逃逸出目标目录
        let out_path = crate::safe_path::ensure_contained(target_dir, Path::new(rel_name))
            .map_err(|_| {
                LiquiModError::Io(std::io::Error::other(format!(
                    "压缩包包含越界路径：{}",
                    raw_name
                )))
            })?;

        if entry.is_dir() {
            std::fs::create_dir_all(&out_path)?;
        } else {
            let entry_size = entry.size();
            if entry_size > MAX_SINGLE_FILE_BYTES {
                return Err(LiquiModError::Io(std::io::Error::other(format!(
                    "单个文件解压大小 ({} MB) 超出安全阈值",
                    entry_size / 1024 / 1024
                ))));
            }
            total_decompressed += entry_size;
            if total_decompressed > MAX_TOTAL_DECOMPRESSED_BYTES {
                return Err(LiquiModError::Io(std::io::Error::other(
                    "解压总数据量超出安全配额，已终止解压以防资源耗尽".to_string(),
                )));
            }

            if let Some(parent) = out_path.parent() {
                std::fs::create_dir_all(parent)?;
            }

            // 如果是 d3dx.ini 且本地已存在，优先保留本地已有 d3dx.ini
            if out_path.file_name().and_then(|n| n.to_str()) == Some("d3dx.ini")
                && out_path.is_file()
            {
                let upstream_path = target_dir.join("d3dx.ini.upstream");
                let mut outfile = std::fs::File::create(upstream_path)?;
                std::io::copy(&mut entry, &mut outfile)?;
                continue;
            }

            let mut outfile = std::fs::File::create(&out_path)?;
            std::io::copy(&mut entry, &mut outfile)?;
        }
    }

    // 确保 Mods 目录存在
    let mods_dir = target_dir.join("Mods");
    if !mods_dir.exists() {
        std::fs::create_dir_all(&mods_dir)?;
    }

    // 确保 d3dx.ini 存在
    let ini_path = target_dir.join("d3dx.ini");
    if !ini_path.exists() {
        std::fs::write(&ini_path, EMBEDDED_D3DX_INI_TEMPLATE)?;
    }

    Ok(())
}

async fn download_package_bytes(
    url: &str,
    mirror_url: Option<&str>,
    github_token: Option<&str>,
    progress_tx: Option<&tokio::sync::mpsc::Sender<MigotoDownloadProgress>>,
    package_name: &str,
    max_bytes: u64,
) -> Result<Vec<u8>> {
    let client = reqwest::Client::builder()
        .user_agent("LiquiMod-XXMI-Compatible")
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|e| LiquiModError::Io(std::io::Error::other(e.to_string())))?;
    let request_url = mirrored_download_url(url, mirror_url);
    let mut request = client.get(&request_url);
    if let Some(header) = github_authorization_header(&request_url, github_token) {
        request = request.header("Authorization", header);
    }
    let response = request.send().await.map_err(|e| {
        LiquiModError::Io(std::io::Error::other(format!(
            "下载 {package_name} 官方套件失败：{e}"
        )))
    })?;
    if !response.status().is_success() {
        return Err(LiquiModError::Io(std::io::Error::other(format!(
            "下载 {package_name} 失败，HTTP 状态码：{}",
            response.status()
        ))));
    }
    let total_bytes = response.content_length();
    if total_bytes.is_some_and(|total| total > max_bytes) {
        return Err(LiquiModError::Io(std::io::Error::other(format!(
            "下载 {package_name} 超过安全大小上限（{} 字节），已中止",
            max_bytes
        ))));
    }
    let mut downloaded_bytes = 0u64;
    let mut data = Vec::new();
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| LiquiModError::Io(std::io::Error::other(e.to_string())))?;
        downloaded_bytes = downloaded_bytes.saturating_add(chunk.len() as u64);
        if downloaded_bytes > max_bytes {
            return Err(LiquiModError::Io(std::io::Error::other(format!(
                "下载 {package_name} 超过安全大小上限（{} 字节），已中止",
                max_bytes
            ))));
        }
        data.extend_from_slice(&chunk);
        if let Some(tx) = progress_tx {
            let percent = total_bytes
                .filter(|total| *total > 0)
                .map(|total| (downloaded_bytes as f32 / total as f32 * 100.0).min(99.0))
                .unwrap_or(50.0);
            let _ = tx
                .send(MigotoDownloadProgress {
                    stage: "downloading".to_string(),
                    percent,
                    downloaded_bytes,
                    total_bytes,
                    message: format!(
                        "正在下载 {package_name}：{} / {}",
                        format_bytes(downloaded_bytes),
                        total_bytes
                            .map(format_bytes)
                            .unwrap_or_else(|| "未知".to_string())
                    ),
                })
                .await;
        }
    }
    Ok(data)
}

fn verify_manifest_files(root: &Path, required: &[&str]) -> Result<()> {
    let manifest_path = root.join("Manifest.json");
    let manifest = serde_json::from_str::<serde_json::Value>(
        &std::fs::read_to_string(&manifest_path).map_err(|_| {
            LiquiModError::Io(std::io::Error::other(format!(
                "XXMI 套件缺少 Manifest.json：{}",
                manifest_path.display()
            )))
        })?,
    )
    .map_err(|e| LiquiModError::Io(std::io::Error::other(e.to_string())))?;
    let signatures = manifest["signatures"].as_object().ok_or_else(|| {
        LiquiModError::Io(std::io::Error::other("XXMI Manifest.json 缺少 signatures"))
    })?;
    for name in required {
        let path = root.join(name);
        if !path.is_file() {
            return Err(LiquiModError::Io(std::io::Error::other(format!(
                "XXMI 套件缺少关键文件：{name}"
            ))));
        }
        let signature = signatures
            .get(*name)
            .and_then(|value| value.as_str())
            .ok_or_else(|| {
                LiquiModError::Io(std::io::Error::other(format!(
                    "XXMI Manifest.json 缺少 {name} 的签名"
                )))
            })?;
        let bytes = std::fs::read(&path)?;
        verify_official_signature(Some(signature), &bytes)?;
    }
    Ok(())
}

fn verify_package_layout(root: &Path, package: PackageKind) -> Result<()> {
    for name in package.required_files() {
        if !root.join(name).is_file() {
            return Err(LiquiModError::Io(std::io::Error::other(format!(
                "{} 官方套件缺少关键文件：{}",
                package.name(),
                name
            ))));
        }
    }
    if package == PackageKind::Xxmi {
        verify_manifest_files(root, &["3dmloader.dll", "d3d11.dll", "d3dcompiler_47.dll"])?;
    }
    Ok(())
}

fn package_staging(data_root: &Path, package: PackageKind) -> Result<tempfile::TempDir> {
    let parent = data_root.join("Packages");
    std::fs::create_dir_all(&parent)?;
    let meta = std::fs::symlink_metadata(&parent)?;
    if !meta.is_dir() || crate::safe_path::is_link(&meta) {
        return Err(std::io::Error::other("组件缓存必须是仓库中的普通目录").into());
    }
    Ok(tempfile::Builder::new()
        .prefix(&format!(".{}-tmp-", package.name()))
        .tempdir_in(parent)?)
}

fn replace_managed_directory(source: &Path, target: &Path) -> Result<()> {
    match std::fs::symlink_metadata(target) {
        Ok(meta) if !meta.is_dir() || crate::safe_path::is_link(&meta) => {
            return Err(std::io::Error::other("组件目录是文件或链接，已保留原有内容").into());
        }
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.into()),
        _ => {}
    }
    let backup = target.with_file_name(format!(
        ".{}.old-{}",
        target
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("package"),
        uuid::Uuid::new_v4()
    ));
    if target.exists() {
        std::fs::rename(target, &backup)?;
    }
    if let Err(error) = std::fs::rename(source, target) {
        if backup.exists() {
            let _ = std::fs::rename(&backup, target);
        }
        return Err(error.into());
    }
    if backup.exists() {
        std::fs::remove_dir_all(backup)?;
    }
    Ok(())
}

fn ensure_standard_d3dx_includes(path: &Path, core_include: &str) -> Result<()> {
    let mut content = std::fs::read_to_string(path)?;
    let core_line = format!("include = {}", core_include);
    let needs_core = !content
        .lines()
        .any(|line| line.trim().eq_ignore_ascii_case(&core_line));
    let needs_mods = !content
        .lines()
        .any(|line| line.trim().eq_ignore_ascii_case("include_recursive = Mods"));
    if !needs_core && !needs_mods {
        return Ok(());
    }
    if !content.ends_with(['\n', '\r']) {
        content.push_str("\r\n");
    }
    content.push_str("\r\n[Include]\r\n");
    if needs_core {
        content.push_str(&format!("{core_line}\r\n"));
    }
    if needs_mods {
        content.push_str("include_recursive = Mods\r\n");
    }
    content.push_str("exclude_recursive = DISABLED*\r\n");
    std::fs::write(path, content)?;
    Ok(())
}

/// 判断运行目录里的 d3dx.ini 是否仍是 LiquiMod 为“仅创建工作区”生成的占位配置。
///
/// 首次启动时需要先创建 Mods 目录，旧实现同时写入了一个精简模板；如果随后不把
/// 官方 SRMI d3dx.ini 替换进去，XXMI 注入链会缺少官方 Loader/Include 配置。
/// 只识别带有 LiquiMod 标记的文件，避免覆盖用户自行维护的标准配置。
fn is_liquimod_placeholder_d3dx_ini(path: &Path) -> bool {
    std::fs::read_to_string(path)
        .map(|content| content.contains("; Managed by LiquiMod"))
        .unwrap_or(false)
}

/// 安装已通过上游 ECDSA 校验的套件到便携式 `Packages` 缓存。
/// 不触碰 Library、Mods 和外部 Mod 源。
pub async fn install_official_package(
    release: &MigotoReleaseInfo,
    data_root: &Path,
    mirror_url: Option<&str>,
    github_token: Option<&str>,
    progress_tx: Option<tokio::sync::mpsc::Sender<MigotoDownloadProgress>>,
    before_replace: impl FnOnce() -> std::io::Result<()> + Send + 'static,
) -> Result<()> {
    let package = PackageKind::from_name(&release.package)
        .ok_or_else(|| std::io::Error::other("未知的运行组件"))?;
    let url = release.download_url.as_deref().ok_or_else(|| {
        LiquiModError::Io(std::io::Error::other("官方 Release 缺少安装包下载地址"))
    })?;
    let data = download_package_bytes(
        url,
        mirror_url,
        github_token,
        progress_tx.as_ref(),
        package.name(),
        MAX_PACKAGE_DOWNLOAD_BYTES,
    )
    .await?;
    if let Some(tx) = &progress_tx {
        let _ = tx
            .send(MigotoDownloadProgress {
                stage: "verifying".to_string(),
                percent: 98.0,
                downloaded_bytes: data.len() as u64,
                total_bytes: Some(data.len() as u64),
                message: format!("正在校验 {} 官方套件签名…", package.name()),
            })
            .await;
    }
    let signature = release.signature.clone();
    let data = tokio::task::spawn_blocking(move || -> Result<_> {
        verify_package_signature(package, signature.as_deref(), &data)?;
        Ok(data)
    })
    .await
    .map_err(std::io::Error::other)??;

    if let Some(tx) = &progress_tx {
        let _ = tx
            .send(MigotoDownloadProgress {
                stage: "extracting".to_string(),
                percent: 99.0,
                downloaded_bytes: data.len() as u64,
                total_bytes: Some(data.len() as u64),
                message: format!("正在安装 {} 官方套件…", package.name()),
            })
            .await;
    }

    let manifest_data = if let Some(manifest_url) = release.manifest_url.as_deref() {
        Some(
            download_package_bytes(
                manifest_url,
                mirror_url,
                github_token,
                None,
                "Manifest.json",
                MAX_MANIFEST_DOWNLOAD_BYTES,
            )
            .await?,
        )
    } else {
        None
    };
    let size = data.len() as u64;
    let data_root = data_root.to_path_buf();
    let release = release.clone();
    tokio::task::spawn_blocking(move || -> Result<()> {
        let staging = package_staging(&data_root, package)?;
        let temp = staging.path();
        extract_migoto_zip_to_dir(&data, temp)?;
        if let Some(manifest) = &manifest_data {
            let _: serde_json::Value = serde_json::from_slice(manifest).map_err(|e| {
                LiquiModError::Io(std::io::Error::other(format!(
                    "{} Manifest.json 无效：{}",
                    package.name(),
                    e
                )))
            })?;
            std::fs::write(temp.join("Manifest.json"), manifest)?;
        } else if package != PackageKind::Xxmi {
            let asset_name = release
                .asset_name
                .as_deref()
                .ok_or_else(|| std::io::Error::other("游戏核心缺少压缩包名称"))?;
            let manifest = serde_json::json!({
                "version": release.tag_name.trim_start_matches('v'),
                "signatures": { asset_name: release.signature.clone().unwrap_or_default() }
            });
            std::fs::write(
                temp.join("Manifest.json"),
                serde_json::to_vec_pretty(&manifest)
                    .map_err(|e| LiquiModError::Io(std::io::Error::other(e.to_string())))?,
            )?;
        }
        verify_package_layout(temp, package)?;
        before_replace()?;
        replace_managed_directory(temp, &package_dir(&data_root, package))
    })
    .await
    .map_err(std::io::Error::other)??;

    if let Some(tx) = &progress_tx {
        let _ = tx
            .send(MigotoDownloadProgress {
                stage: "completed".to_string(),
                percent: 100.0,
                downloaded_bytes: size,
                total_bytes: Some(size),
                message: format!("{} 官方套件已安装并完成签名校验", package.name()),
            })
            .await;
    }
    Ok(())
}

fn copy_directory_contents(source: &Path, target: &Path, skip: &[&str]) -> Result<()> {
    if !source.is_dir() {
        return Ok(());
    }
    std::fs::create_dir_all(target)?;
    for entry in std::fs::read_dir(source)? {
        let entry = entry?;
        let name = entry.file_name();
        let name_text = name.to_string_lossy();
        if skip
            .iter()
            .any(|value| name_text.eq_ignore_ascii_case(value))
        {
            continue;
        }
        let source_path = entry.path();
        let target_path = target.join(&name);
        if entry.file_type()?.is_dir() {
            copy_directory_contents(&source_path, &target_path, skip)?;
        } else if entry.file_type()?.is_file() {
            if let Some(parent) = target_path.parent() {
                std::fs::create_dir_all(parent)?;
            }
            std::fs::copy(source_path, target_path)?;
        }
    }
    Ok(())
}

/// 将崩坏：星穹铁道 SRMI 包和 XXMI 二进制部署成标准的便携式 3DMigoto 工作区。
/// `Mods` 目录只由上层 Deployer 建立 Junction，不会复制 Mod 实体文件。
pub fn prepare_managed_runtime(
    data_root: &Path,
    game_exe: &Path,
    mode: crate::d3d::MigotoWorkMode,
    delay_ms: u64,
) -> Result<RuntimePaths> {
    prepare_managed_runtime_for(
        data_root,
        game_exe,
        mode,
        delay_ms,
        crate::games::adapter("hsr"),
    )
}

/// 按游戏核心套件（SRMI / GIMI）准备托管运行时与注入 DLL。
pub fn prepare_managed_runtime_for(
    data_root: &Path,
    game_exe: &Path,
    mode: crate::d3d::MigotoWorkMode,
    delay_ms: u64,
    game: &dyn crate::games::Game,
) -> Result<RuntimePaths> {
    let core_package = PackageKind::game_core(game.core_package_name())?;
    let core_name = game.core_package_name();
    let core = package_status(data_root, core_package);
    let xxmi = package_status(data_root, PackageKind::Xxmi);
    if !core.ready || !xxmi.ready {
        return Err(LiquiModError::Io(std::io::Error::other(format!(
            "XXMI/{core_name} 核心尚未安装完整（{core_name} 缺少 {:?}；XXMI 缺少 {:?}）",
            core.missing_files, xxmi.missing_files
        ))));
    }
    let paths = runtime_paths(data_root);
    std::fs::create_dir_all(&paths.runtime_root)?;
    let package_ini = package_file(data_root, core_package, "d3dx.ini");
    if package_ini.is_file()
        && (!paths.d3dx_ini.is_file() || is_liquimod_placeholder_d3dx_ini(&paths.d3dx_ini))
    {
        std::fs::copy(package_ini, &paths.d3dx_ini)?;
    }
    if !paths.d3dx_ini.is_file() {
        init_migoto_workspace_for(&paths.runtime_root, core_name)?;
    }
    copy_directory_contents(
        &package_dir(data_root, core_package),
        &paths.runtime_root,
        &[
            "Manifest.json",
            "Mods",
            "ShaderFixes",
            "ShaderCache",
            "d3dx.ini",
        ],
    )?;
    let package_user_ini = package_file(data_root, core_package, "d3dx_user.ini");
    let runtime_user_ini = paths.runtime_root.join("d3dx_user.ini");
    if package_user_ini.is_file() && !runtime_user_ini.is_file() {
        std::fs::copy(package_user_ini, runtime_user_ini)?;
    }
    std::fs::create_dir_all(&paths.mods_dir)?;
    std::fs::create_dir_all(paths.runtime_root.join("ShaderFixes"))?;
    ensure_standard_d3dx_includes(&paths.d3dx_ini, game.core_include())?;
    std::fs::copy(
        package_file(data_root, PackageKind::Xxmi, "d3d11.dll"),
        &paths.d3d11_dll,
    )?;
    std::fs::copy(
        package_file(data_root, PackageKind::Xxmi, "d3dcompiler_47.dll"),
        &paths.d3dcompiler_dll,
    )?;
    let package_nvapi = package_file(data_root, PackageKind::Xxmi, "nvapi64.dll");
    if package_nvapi.is_file() {
        std::fs::copy(package_nvapi, &paths.nvapi_dll)?;
    }
    let target_name = crate::discovery::game_process_name(game_exe)?;
    crate::d3d::update_d3dx_ini_target(&paths.d3dx_ini, Path::new(target_name))?;
    crate::d3d::ensure_xxmi_loader_name(&paths.d3dx_ini)?;
    crate::d3d::update_d3dx_ini_initialization_delay(&paths.d3dx_ini, delay_ms)?;
    crate::d3d::update_d3dx_ini_mode(&paths.d3dx_ini, mode)?;
    Ok(paths)
}

fn format_bytes(bytes: u64) -> String {
    if bytes < 1024 {
        format!("{} B", bytes)
    } else if bytes < 1024 * 1024 {
        format!("{:.1} KB", bytes as f64 / 1024.0)
    } else {
        format!("{:.1} MB", bytes as f64 / (1024.0 * 1024.0))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn game_packages_and_workspaces_are_scoped_to_the_game() {
        let temp = tempfile::tempdir().unwrap();
        for id in ["hsr", "genshin", "zzz", "wuwa"] {
            let game = crate::games::adapter(id);
            let core = PackageKind::game_core(game.core_package_name()).unwrap();
            let root = temp.path().join(id);
            let workspace = runtime_paths(&root).runtime_root;
            let ini = init_migoto_workspace_for(&workspace, core.name()).unwrap();
            let content = std::fs::read_to_string(&ini).unwrap();
            assert!(content
                .to_ascii_lowercase()
                .contains(&game.default_target_hint().to_ascii_lowercase()));
            assert!(content.contains(game.core_include()));
            std::fs::write(&ini, "; custom").unwrap();
            init_migoto_workspace_for(&workspace, core.name()).unwrap();
            assert_eq!(std::fs::read_to_string(ini).unwrap(), "; custom");

            let statuses = package_statuses_for(&root, core.name());
            assert_eq!(statuses.len(), 2);
            assert_eq!(statuses[0].package, core);
            assert_eq!(statuses[1].package, PackageKind::Xxmi);
            assert!(!statuses[0].ready);
            assert!(statuses[0]
                .missing_files
                .iter()
                .any(|f| f == game.core_include()));
            let failure = prepare_managed_runtime_for(
                &root,
                Path::new(game.default_target_hint()),
                crate::d3d::MigotoWorkMode::Play,
                0,
                game,
            )
            .unwrap_err();
            assert!(failure.to_string().contains(game.core_package_name()));
            assert!(!runtime_paths(&root).d3d11_dll.exists());
        }
        for invalid in ["XXMI", "unknown", ""] {
            let root = temp.path().join("invalid");
            assert!(package_statuses_for(&root, invalid).is_empty());
            assert!(init_migoto_workspace_for(&root, invalid).is_err());
            assert!(seed_bundled_packages_for(&root, invalid).is_err());
            assert!(!root.exists());
        }
    }

    #[test]
    fn installing_a_package_preserves_unrelated_files() {
        let temp = tempfile::tempdir().unwrap();
        let stage = package_staging(temp.path(), PackageKind::Zzmi).unwrap();
        let target = package_dir(temp.path(), PackageKind::Zzmi);
        std::fs::write(&target, "user file").unwrap();
        assert!(replace_managed_directory(stage.path(), &target).is_err());
        assert_eq!(std::fs::read_to_string(target).unwrap(), "user file");
    }

    #[test]
    fn test_init_migoto_workspace() {
        let temp = tempfile::tempdir().unwrap();
        let target = temp.path().join("SRMI");

        assert!(!is_migoto_workspace(&target));
        let ini = init_migoto_workspace(&target).unwrap();
        assert!(ini.is_file());
        assert!(is_migoto_workspace(&target));
        assert!(target.join("Mods").is_dir());
        assert!(target.join("ShaderFixes").is_dir());

        let content = std::fs::read_to_string(&ini).unwrap();
        assert!(content.contains("[Loader]"));
        assert!(content.contains("target = StarRail.exe"));
    }

    #[test]
    fn prepare_managed_runtime_replaces_liquimod_placeholder_with_official_ini() {
        let temp = tempfile::tempdir().unwrap();
        let packages =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../../assets/builtin-core/Packages");
        copy_directory_contents(&packages, &temp.path().join("Packages"), &[]).unwrap();

        let runtime_root = temp.path().join("3DMigoto");
        init_migoto_workspace(&runtime_root).unwrap();
        assert!(is_liquimod_placeholder_d3dx_ini(
            &runtime_root.join("d3dx.ini")
        ));

        let paths = prepare_managed_runtime(
            temp.path(),
            Path::new("StarRail.exe"),
            crate::d3d::MigotoWorkMode::Play,
            0,
        )
        .unwrap();
        let content = std::fs::read_to_string(&paths.d3dx_ini).unwrap();

        assert!(!content.contains("; Managed by LiquiMod"));
        assert!(content.contains("loader = XXMI Launcher.exe"));
        assert!(content.contains("include = Core\\SRMI\\main.ini"));
        assert!(content.contains("include_recursive = Mods"));

        std::fs::write(
            &paths.d3dx_ini,
            content.replace("loader = XXMI Launcher.exe", "loader = liquimod-app.exe"),
        )
        .unwrap();
        let paths = prepare_managed_runtime(
            temp.path(),
            Path::new("StarRail.exe"),
            crate::d3d::MigotoWorkMode::Play,
            0,
        )
        .unwrap();
        let migrated_content = std::fs::read_to_string(&paths.d3dx_ini).unwrap();
        assert!(migrated_content.contains("loader = XXMI Launcher.exe"));
        assert!(!migrated_content.contains("loader = liquimod-app.exe"));
    }

    #[test]
    fn test_extract_migoto_zip_strips_common_prefix() {
        use std::io::Write;
        let mut zip_data = Vec::new();
        {
            let mut writer = zip::ZipWriter::new(std::io::Cursor::new(&mut zip_data));
            let options = zip::write::SimpleFileOptions::default();
            writer
                .start_file("SRMI-PACKAGE-v2.4.2/d3d11.dll", options)
                .unwrap();
            writer.write_all(b"fake d3d11").unwrap();
            writer
                .start_file("SRMI-PACKAGE-v2.4.2/ShaderFixes/fix.hlsl", options)
                .unwrap();
            writer.write_all(b"fake shader").unwrap();
            writer.finish().unwrap();
        }

        let temp = tempfile::tempdir().unwrap();
        extract_migoto_zip_to_dir(&zip_data, temp.path()).unwrap();

        assert!(temp.path().join("d3d11.dll").is_file());
        assert!(temp.path().join("ShaderFixes/fix.hlsl").is_file());
        assert!(temp.path().join("Mods").is_dir());
        assert!(temp.path().join("d3dx.ini").is_file());
    }

    #[test]
    fn bundled_core_packages_have_official_layout() {
        let packages =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../../assets/builtin-core/Packages");
        verify_package_layout(&packages.join("SRMI"), PackageKind::Srmi).unwrap();
        verify_package_layout(&packages.join("XXMI"), PackageKind::Xxmi).unwrap();
        verify_package_layout(&packages.join("GIMI"), PackageKind::Gimi).unwrap();
        let statuses = package_statuses_for(tempfile::tempdir().unwrap().path(), "GIMI");
        assert_eq!(statuses[0].package, PackageKind::Gimi);
        assert_eq!(statuses[1].package, PackageKind::Xxmi);
    }

    #[test]
    fn github_throttle_uses_retry_after_and_only_exhausted_reset() {
        use reqwest::StatusCode;
        let mut headers = reqwest::header::HeaderMap::new();
        headers.insert("x-ratelimit-reset", "1121".parse().unwrap());
        assert!(github_failure_hint(StatusCode::FORBIDDEN, &headers, 1000).contains("访问被拒绝"));
        assert!(
            github_failure_hint(StatusCode::TOO_MANY_REQUESTS, &headers, 1000).contains("稍后")
        );
        headers.insert("retry-after", "25".parse().unwrap());
        assert!(github_failure_hint(StatusCode::FORBIDDEN, &headers, 1000).contains("25 秒"));
        headers.insert("x-ratelimit-remaining", "0".parse().unwrap());
        assert!(
            github_failure_hint(StatusCode::TOO_MANY_REQUESTS, &headers, 1000).contains("3 分钟")
        );
        assert!(github_failure_hint(StatusCode::FORBIDDEN, &headers, 1120).contains("25 秒"));
        headers.remove("retry-after");
        assert!(github_failure_hint(StatusCode::FORBIDDEN, &headers, 1120).contains("1 秒"));
        assert!(github_failure_hint(StatusCode::FORBIDDEN, &headers, 1122).contains("稍后"));
        headers.insert("x-ratelimit-reset", "invalid".parse().unwrap());
        assert!(github_failure_hint(StatusCode::FORBIDDEN, &headers, 1000).contains("稍后"));
        assert!(github_failure_hint(StatusCode::NOT_FOUND, &headers, 1000).is_empty());
    }

    #[test]
    fn github_token_only_sent_to_trusted_https_hosts() {
        assert_eq!(
            github_authorization_header(
                "https://api.github.com/repos/owner/repo/releases/latest",
                Some(" secret "),
            ),
            Some("token secret".to_string())
        );
        assert!(
            github_authorization_header("https://github.com/owner/repo", Some("secret")).is_some()
        );
        assert!(github_authorization_header(
            "https://objects.githubusercontent.com/releases/pkg.zip",
            Some("secret")
        )
        .is_some());
        assert!(github_authorization_header(
            "http://api.github.com/repos/owner/repo",
            Some("secret")
        )
        .is_none());
        assert!(github_authorization_header(
            "https://mirror.example.com/api.github.com",
            Some("secret")
        )
        .is_none());
        assert!(github_authorization_header(
            "https://api.github.com.evil.example/repos",
            Some("secret")
        )
        .is_none());
        assert!(
            github_authorization_header("https://user@evil.example/repos", Some("secret"))
                .is_none()
        );
        assert!(github_authorization_header("https://api.github.com/repos", None).is_none());
        assert!(github_authorization_header("https://api.github.com/repos", Some("   ")).is_none());
    }

    #[test]
    fn init_migoto_workspace_for_gimi_writes_genshin_template() {
        let temp = tempfile::tempdir().unwrap();
        let target = temp.path().join("3DMigoto");
        let ini = init_migoto_workspace_for(&target, "GIMI").unwrap();
        let content = std::fs::read_to_string(&ini).unwrap();
        assert!(content.contains("; 3Dmigoto for Genshin Impact (GIMI)"));
        assert!(content.contains("target = GenshinImpact.exe"));
        assert!(content.contains("include = Core\\GIMI\\main.ini"));
    }

    #[test]
    fn prepare_managed_runtime_for_genshin_uses_gimi_core() {
        let temp = tempfile::tempdir().unwrap();
        let packages =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../../assets/builtin-core/Packages");
        copy_directory_contents(&packages, &temp.path().join("Packages"), &[]).unwrap();
        let runtime_root = temp.path().join("3DMigoto");
        init_migoto_workspace_for(&runtime_root, "GIMI").unwrap();
        assert!(is_liquimod_placeholder_d3dx_ini(
            &runtime_root.join("d3dx.ini")
        ));

        let game = crate::games::genshin::Genshin::shared();
        let paths = prepare_managed_runtime_for(
            temp.path(),
            Path::new("GenshinImpact.exe"),
            crate::d3d::MigotoWorkMode::Play,
            0,
            game,
        )
        .unwrap();
        let content = std::fs::read_to_string(&paths.d3dx_ini).unwrap();
        assert!(!content.contains("; Managed by LiquiMod"));
        assert!(content.contains("loader = XXMI Launcher.exe"));
        assert!(content.contains("include = Core\\GIMI\\main.ini"));
        assert!(content.contains("include_recursive = Mods"));
        assert!(content.contains("target = GenshinImpact.exe"));
        assert!(paths
            .runtime_root
            .join("Core")
            .join("GIMI")
            .join("main.ini")
            .is_file());
        assert!(paths.d3d11_dll.is_file());
    }
}
