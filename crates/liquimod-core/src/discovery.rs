//! 游戏安装路径与执行体智能嗅探模块（支持崩坏：星穹铁道、原神，涵盖国服、国际服与 HoYoPlay）

use std::path::{Component, Path, PathBuf};

use crate::games;

fn game_exe_names(game_id: &str) -> &'static [&'static str] {
    match game_id {
        "genshin" => &["GenshinImpact.exe", "YuanShen.exe"],
        _ => &["StarRail.exe"],
    }
}

fn game_data_tokens(game_id: &str) -> &'static [&'static str] {
    match game_id {
        "genshin" => &["GenshinImpact_Data", "YuanShen_Data"],
        _ => &["StarRail_Data"],
    }
}

fn log_profile_dirs(game_id: &str) -> &'static [&'static str] {
    match game_id {
        "genshin" => &["miHoYo/原神", "miHoYo/Genshin Impact"],
        _ => &["miHoYo/崩坏：星穹铁道", "Cognosphere/Star Rail"],
    }
}

fn registry_keys(game_id: &str) -> &'static [&'static str] {
    match game_id {
        "genshin" => &[
            r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\Genshin Impact",
            r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\原神",
            r"HKLM\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\Genshin Impact",
            r"HKLM\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\原神",
            r"HKCU\SOFTWARE\miHoYo\Genshin Impact",
            r"HKCU\SOFTWARE\miHoYo\原神",
            r"HKCU\SOFTWARE\Cognosphere\Genshin Impact",
        ],
        _ => &[
            r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\崩坏：星穹铁道",
            r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\Star Rail",
            r"HKCU\SOFTWARE\miHoYo\崩坏：星穹铁道",
            r"HKCU\SOFTWARE\Cognosphere\Star Rail",
            r"HKLM\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\崩坏：星穹铁道",
            r"HKLM\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\Star Rail",
        ],
    }
}

fn registry_relative_dirs(game_id: &str) -> &'static [&'static str] {
    match game_id {
        "genshin" => &[
            "",
            "Game",
            "Games",
            "games",
            "Genshin Impact Game",
            "games/Genshin Impact Game",
            "Genshin Impact/Genshin Impact Game",
        ],
        _ => &[
            "",
            "Game",
            "Games",
            "games",
            "Star Rail/Game",
            "games/Star Rail Game",
        ],
    }
}

fn common_candidate_dirs(game_id: &str) -> Vec<PathBuf> {
    let drives = ["C", "D", "E", "F"];
    let mut dirs = Vec::new();
    if game_id == "genshin" {
        let rels = [
            r"Program Files\HoYoPlay\games\Genshin Impact Game",
            r"Program Files (x86)\HoYoPlay\games\Genshin Impact Game",
            r"Program Files\Genshin Impact\Genshin Impact Game",
            r"Program Files\Genshin Impact Game",
            r"HoYoPlay\games\Genshin Impact Game",
            r"Genshin Impact\Genshin Impact Game",
            r"Genshin Impact Game",
            r"Games\Genshin Impact Game",
        ];
        for drive in drives {
            let root = PathBuf::from(format!("{drive}:\\"));
            for rel in rels {
                dirs.push(root.join(rel));
            }
        }
    } else {
        let rels = [
            r"Program Files\Star Rail\Game",
            r"Program Files\Star Rail Games",
            r"Program Files\HoYoPlay\games\Star Rail Game",
            r"HoYoPlay\games\Star Rail Game",
            r"Star Rail\Game",
            r"Star Rail Games",
            r"Games\Star Rail Games",
        ];
        for drive in drives {
            let root = PathBuf::from(format!("{drive}:\\"));
            for rel in rels {
                dirs.push(root.join(rel));
            }
        }
    }
    dirs
}

fn launcher_candidate_paths() -> Vec<PathBuf> {
    let drives = ["C", "D", "E", "F"];
    let rels = [
        r"miHoYo Launcher\launcher.exe",
        r"miHoYo Launcher\HYP.exe",
        r"Program Files\miHoYo Launcher\launcher.exe",
        r"Program Files\miHoYo Launcher\HYP.exe",
        r"HoYoPlay\launcher.exe",
        r"HoYoPlay\HYP.exe",
        r"Program Files\HoYoPlay\launcher.exe",
        r"Program Files\HoYoPlay\HYP.exe",
        r"Program Files (x86)\HoYoPlay\launcher.exe",
        r"Program Files (x86)\HoYoPlay\HYP.exe",
        r"Star Rail\launcher.exe",
        r"Star Rail Games\launcher.exe",
        r"Program Files\Star Rail\launcher.exe",
        r"Genshin Impact\launcher.exe",
        r"Program Files\Genshin Impact\launcher.exe",
    ];
    let mut paths = Vec::new();
    for drive in drives {
        let root = PathBuf::from(format!("{drive}:\\"));
        for rel in rels {
            paths.push(root.join(rel));
        }
    }
    paths
}

fn find_exe_in_dir(dir: &Path, game_id: &str) -> Option<PathBuf> {
    for exe in game_exe_names(game_id) {
        let candidate = dir.join(exe);
        if is_valid_game_exe_for(&candidate, game_id) {
            return Some(candidate);
        }
    }
    None
}

fn find_exe_in_base(base: &Path, game_id: &str) -> Option<PathBuf> {
    for rel in registry_relative_dirs(game_id) {
        let dir = if rel.is_empty() {
            base.to_path_buf()
        } else {
            base.join(rel)
        };
        if let Some(exe) = find_exe_in_dir(&dir, game_id) {
            return Some(exe);
        }
    }
    None
}

/// 尝试全自动嗅探定位系统中的游戏主程序（默认崩坏：星穹铁道）
pub fn auto_detect_game_exe() -> Option<PathBuf> {
    auto_detect_game_exe_for("hsr")
}

/// 按游戏 id 全自动嗅探定位游戏主程序
pub fn auto_detect_game_exe_for(game_id: &str) -> Option<PathBuf> {
    // 1. 优先尝试从 Player.log / output_log.txt 日志中提取真实运行路径
    if let Some(exe) = detect_from_player_logs_for(game_id) {
        if is_valid_game_exe_for(&exe, game_id) {
            return Some(exe);
        }
    }

    // 2. 尝试从 Windows 注册表中嗅探安装目录（Windows 专属）
    #[cfg(windows)]
    {
        if let Some(exe) = detect_from_windows_registry_for(game_id) {
            if is_valid_game_exe_for(&exe, game_id) {
                return Some(exe);
            }
        }
    }

    // 3. 常见默认盘符与游戏目录启发式扫描
    for dir in common_candidate_dirs(game_id) {
        if let Some(exe) = find_exe_in_dir(&dir, game_id) {
            return Some(exe);
        }
    }

    None
}

/// 根据已知的游戏主程序路径推导并查找官方启动器 (launcher.exe / HYP.exe / HoYoPlay.exe)
pub fn find_launcher_from_game_exe(game_exe: &Path) -> Option<PathBuf> {
    let game_dir = game_exe.parent()?;
    let launcher_names = ["launcher.exe", "HYP.exe", "HoYoPlay.exe"];

    // 常见结构 1: .../Genshin Impact Game/GenshinImpact.exe -> .../launcher.exe（最多向上 3 层）
    let mut cursor = game_dir;
    for _ in 0..4 {
        for name in &launcher_names {
            let p = cursor.join(name);
            if p.is_file() {
                return Some(p);
            }
        }
        match cursor.parent() {
            Some(parent) if parent != cursor => cursor = parent,
            _ => break,
        }
    }

    // 常见结构 2: 游戏所在盘符下的启动器目录 (如 D:\miHoYo Launcher\launcher.exe)
    if let Some(root_path) = volume_root(game_dir) {
        for rel in &[
            r"miHoYo Launcher\launcher.exe",
            r"miHoYo Launcher\HYP.exe",
            r"Program Files\miHoYo Launcher\launcher.exe",
            r"HoYoPlay\launcher.exe",
            r"HoYoPlay\HYP.exe",
            r"Genshin Impact\launcher.exe",
            r"Star Rail\launcher.exe",
        ] {
            let p = root_path.join(rel);
            if p.is_file() {
                return Some(p);
            }
        }
    }
    None
}

/// 取路径的卷根（如 `D:\` 或 UNC 共享根），丢弃相对路径，避免生成盘符相对路径。
fn volume_root(path: &Path) -> Option<PathBuf> {
    let mut root = PathBuf::new();
    let mut has_root = false;
    for component in path.components() {
        match component {
            Component::Prefix(_) => root.push(component.as_os_str()),
            Component::RootDir => {
                root.push(component.as_os_str());
                has_root = true;
            }
            _ => break,
        }
    }
    has_root.then_some(root)
}

/// 尝试全自动探测系统中的崩铁官方启动器
pub fn auto_detect_official_launcher() -> Option<PathBuf> {
    auto_detect_official_launcher_for("hsr")
}

/// 按游戏 id 全自动探测官方启动器
pub fn auto_detect_official_launcher_for(game_id: &str) -> Option<PathBuf> {
    // 1. 若能探测到游戏本体则优先推导
    if let Some(launcher) = auto_detect_game_exe_for(game_id)
        .and_then(|game_exe| find_launcher_from_game_exe(&game_exe))
    {
        return Some(launcher);
    }

    // 2. 常见官方安装路径启发式探测 (包含国服 miHoYo Launcher 与 HoYoPlay)
    launcher_candidate_paths().into_iter().find(|p| p.is_file())
}

/// 检查给定路径是否为有效存在的 StarRail.exe
pub fn is_valid_game_exe(path: &Path) -> bool {
    is_valid_game_exe_for(path, "hsr")
}

/// 按游戏 id 检查给定路径是否为有效存在的游戏主程序
pub fn is_valid_game_exe_for(path: &Path, game_id: &str) -> bool {
    if !path.is_file() {
        return false;
    }
    let process_names = games::adapter(game_id).process_names();
    path.file_name()
        .and_then(|n| n.to_str())
        .map(|name| {
            process_names
                .iter()
                .any(|expected| name.eq_ignore_ascii_case(expected))
        })
        .unwrap_or(false)
}

fn local_low_roots() -> Vec<PathBuf> {
    let mut roots = Vec::new();
    if let Ok(local_appdata) = std::env::var("LOCALAPPDATA") {
        let root = PathBuf::from(&local_appdata).join("..").join("LocalLow");
        if !roots.iter().any(|existing| existing == &root) {
            roots.push(root);
        }
    }
    if let Ok(user_profile) = std::env::var("USERPROFILE") {
        let root = PathBuf::from(&user_profile)
            .join("AppData")
            .join("LocalLow");
        if !roots.iter().any(|existing| existing == &root) {
            roots.push(root);
        }
    }
    roots
}

/// 从 Unity 运行日志中分析崩铁游戏主程序所在路径
pub fn detect_from_player_logs() -> Option<PathBuf> {
    detect_from_player_logs_for("hsr")
}

/// 按游戏 id 从 Unity 运行日志中分析游戏主程序所在路径
pub fn detect_from_player_logs_for(game_id: &str) -> Option<PathBuf> {
    let log_names = ["Player.log", "output_log.txt"];
    for root in local_low_roots() {
        for profile in log_profile_dirs(game_id) {
            let dir = root.join(profile);
            for log_name in log_names {
                let log_path = dir.join(log_name);
                if !log_path.is_file() {
                    continue;
                }
                let Ok(content) = std::fs::read_to_string(&log_path) else {
                    continue;
                };
                if let Some(exe) = parse_exe_from_log_content_for(&content, game_id) {
                    if is_valid_game_exe_for(&exe, game_id) {
                        return Some(exe);
                    }
                }
            }
        }
    }
    None
}

/// 在文本中查找第一个形如盘符绝对路径起点的位置（如 C:\ 或 D:/）
fn find_drive_start(s: &str) -> Option<usize> {
    let bytes = s.as_bytes();
    if bytes.len() < 3 {
        return None;
    }
    let mut i = 0;
    while i + 2 < bytes.len() {
        let b = bytes[i];
        let prev_is_alnum = i > 0 && bytes[i - 1].is_ascii_alphanumeric();
        if b.is_ascii_alphabetic()
            && bytes[i + 1] == b':'
            && (bytes[i + 2] == b'\\' || bytes[i + 2] == b'/')
            && !prev_is_alnum
        {
            return Some(i);
        }
        i += 1;
    }
    None
}

/// 从日志文本中抽取崩铁游戏目录（例如匹配 StarRail_Data\Plugins 或 Loading player data from）
pub fn parse_exe_from_log_content(content: &str) -> Option<PathBuf> {
    parse_exe_from_log_content_for(content, "hsr")
}

/// 按游戏 id 从日志文本中抽取游戏主程序路径
pub fn parse_exe_from_log_content_for(content: &str, game_id: &str) -> Option<PathBuf> {
    let exe_names_lower: Vec<String> = game_exe_names(game_id)
        .iter()
        .map(|name| name.to_ascii_lowercase())
        .collect();

    for line in content.lines() {
        let lower = line.to_ascii_lowercase();

        // 模式 1: 通过 *_Data 目录反推游戏目录
        for token in game_data_tokens(game_id) {
            let token_lower = token.to_ascii_lowercase();
            for (idx, _) in lower.match_indices(&token_lower) {
                let prefix = &line[..idx];
                let Some(drive_start) = find_drive_start(prefix) else {
                    continue;
                };
                let dir_str =
                    prefix[drive_start..].trim_end_matches(['/', '\\', '"', '\'', ' ', '\t']);
                if dir_str.is_empty() {
                    continue;
                }
                if let Some(exe) = find_exe_in_dir(Path::new(dir_str), game_id) {
                    return Some(exe);
                }
            }
        }

        // 模式 2: 日志直接包含游戏主程序路径
        for exe_lower in &exe_names_lower {
            for (idx, _) in lower.match_indices(exe_lower) {
                let prefix = &lower[..idx];
                let Some(drive_start) = find_drive_start(prefix) else {
                    continue;
                };
                let end = idx + exe_lower.len();
                let candidate_str =
                    line[drive_start..end].trim_end_matches(['"', '\'', ' ', '\t', '\r', '\n']);
                let candidate = PathBuf::from(candidate_str);
                if is_valid_game_exe_for(&candidate, game_id) {
                    return Some(candidate);
                }
            }
        }
    }
    None
}

#[cfg(windows)]
fn detect_from_windows_registry_for(game_id: &str) -> Option<PathBuf> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;

    let val_names = [
        "InstallPath",
        "Install_Path",
        "Path",
        "GameInstallPath",
        "GamePath",
    ];

    for key in registry_keys(game_id) {
        for val in &val_names {
            let output = std::process::Command::new("reg")
                .args(["query", key, "/v", val])
                .creation_flags(CREATE_NO_WINDOW)
                .output()
                .ok();

            let Some(out) = output else {
                continue;
            };
            if !out.status.success() {
                continue;
            }
            let text = String::from_utf8_lossy(&out.stdout);
            for line in text.lines() {
                let marker = if line.contains("REG_EXPAND_SZ") {
                    Some("REG_EXPAND_SZ")
                } else if line.contains("REG_SZ") {
                    Some("REG_SZ")
                } else {
                    None
                };
                let Some(marker) = marker else {
                    continue;
                };
                let Some((_, rest)) = line.split_once(marker) else {
                    continue;
                };
                let clean_dir = rest.trim().trim_matches('"');
                if clean_dir.is_empty() {
                    continue;
                }
                if let Some(exe) = find_exe_in_base(Path::new(clean_dir), game_id) {
                    return Some(exe);
                }
            }
        }
    }

    None
}

#[cfg(not(windows))]
fn detect_from_windows_registry_for(_game_id: &str) -> Option<PathBuf> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TempDir(PathBuf);

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn temp_dir(tag: &str) -> TempDir {
        let path =
            std::env::temp_dir().join(format!("liquimod-discovery-{}-{}", tag, std::process::id()));
        let _ = std::fs::remove_dir_all(&path);
        std::fs::create_dir_all(&path).unwrap();
        TempDir(path)
    }

    fn canonical(path: &Path) -> PathBuf {
        path.canonicalize().unwrap_or_else(|_| path.to_path_buf())
    }

    #[test]
    fn parses_hsr_exe_from_log_with_spaces() {
        let temp = temp_dir("hsr");
        let game_dir = temp.0.join("Star Rail Games");
        std::fs::create_dir_all(game_dir.join("StarRail_Data")).unwrap();
        let exe = game_dir.join("StarRail.exe");
        std::fs::write(&exe, b"").unwrap();

        let dir_text = game_dir.display().to_string().replace('\\', "/");
        let log = format!(
            "Initialize engine version: 2019.4.40f1\r\n[Subsystems] Discovering subsystems at path {dir_text}/StarRail_Data/UnitySubsystems\r\nSetting Plugin DLL path to: {dir_text}/StarRail_Data\\Plugins\\x86_64\r\n"
        );

        let found = parse_exe_from_log_content_for(&log, "hsr").expect("应该定位到崩铁主程序");
        assert_eq!(canonical(&found), canonical(&exe));
        assert!(is_valid_game_exe_for(&found, "hsr"));
        assert!(!is_valid_game_exe_for(&found, "genshin"));
        assert!(parse_exe_from_log_content_for(&log, "genshin").is_none());
    }

    #[test]
    fn parses_genshin_exe_from_log_for_both_regions() {
        let temp = temp_dir("genshin");
        let dir_intl = temp
            .0
            .join("HoYoPlay")
            .join("games")
            .join("Genshin Impact Game");
        std::fs::create_dir_all(dir_intl.join("GenshinImpact_Data")).unwrap();
        let exe_intl = dir_intl.join("GenshinImpact.exe");
        std::fs::write(&exe_intl, b"").unwrap();

        let log_intl = format!(
            "Loading player data from {} ...",
            dir_intl.join("GenshinImpact_Data").display()
        );
        let found_intl =
            parse_exe_from_log_content_for(&log_intl, "genshin").expect("应该定位到国际服主程序");
        assert_eq!(canonical(&found_intl), canonical(&exe_intl));
        assert!(parse_exe_from_log_content_for(&log_intl, "hsr").is_none());

        let dir_cn = temp.0.join("Genshin Impact Game");
        std::fs::create_dir_all(dir_cn.join("YuanShen_Data")).unwrap();
        let exe_cn = dir_cn.join("YuanShen.exe");
        std::fs::write(&exe_cn, b"").unwrap();
        let log_cn = format!(
            "Setting Plugin DLL path to: {}",
            dir_cn.join("YuanShen_Data").join("Plugins").display()
        );
        let found_cn =
            parse_exe_from_log_content_for(&log_cn, "genshin").expect("应该定位到国服主程序");
        assert_eq!(canonical(&found_cn), canonical(&exe_cn));

        let log_direct = format!("[Info] Launching \"{}\" with args", exe_intl.display());
        let found_direct = parse_exe_from_log_content_for(&log_direct, "genshin")
            .expect("应该从直连路径定位主程序");
        assert_eq!(canonical(&found_direct), canonical(&exe_intl));
    }

    #[test]
    fn ignores_missing_executables_in_log() {
        let temp = temp_dir("missing");
        let dir = temp.0.join("Genshin Impact Game");
        std::fs::create_dir_all(dir.join("YuanShen_Data")).unwrap();
        let log = format!(
            "Setting Plugin DLL path to: {}",
            dir.join("YuanShen_Data").join("Plugins").display()
        );
        assert!(parse_exe_from_log_content_for(&log, "genshin").is_none());
    }

    #[test]
    fn rejects_other_game_and_launcher_executables() {
        let temp = temp_dir("validate");
        let dir = temp.0.join("mix");
        std::fs::create_dir_all(&dir).unwrap();
        let starrail = dir.join("StarRail.exe");
        let genshin = dir.join("GenshinImpact.exe");
        let yuan = dir.join("YuanShen.exe");
        let launcher = dir.join("launcher.exe");
        for p in [&starrail, &genshin, &yuan, &launcher] {
            std::fs::write(p, b"").unwrap();
        }

        assert!(is_valid_game_exe(&starrail));
        assert!(!is_valid_game_exe_for(&starrail, "genshin"));
        assert!(!is_valid_game_exe(&genshin));
        assert!(is_valid_game_exe_for(&genshin, "genshin"));
        assert!(is_valid_game_exe_for(&yuan, "genshin"));
        assert!(!is_valid_game_exe_for(&launcher, "hsr"));
        assert!(!is_valid_game_exe_for(&launcher, "genshin"));
    }

    #[test]
    fn volume_root_discards_relative_paths() {
        assert!(volume_root(&Path::new("Games").join("StarRail.exe")).is_none());
    }

    #[cfg(windows)]
    #[test]
    fn volume_root_keeps_drive_and_unc_roots() {
        assert_eq!(
            volume_root(Path::new(r"D:\Games\Star Rail\StarRail.exe")),
            Some(PathBuf::from(r"D:\"))
        );
        assert_eq!(
            volume_root(Path::new(r"\\server\share\Games\StarRail.exe")),
            Some(PathBuf::from(r"\\server\share\"))
        );
    }
}
