//! 手动核对上游发布包，仅写临时目录，不运行游戏或下载到用户的数据根。
//! cargo run -p liquimod-core --example check_game_packages -- zzz wuwa

use liquimod_core::{d3d::MigotoWorkMode, games::GameRegistry, migoto_sync::*};
use std::{error::Error, path::Path};

#[tokio::main]
async fn main() -> Result<(), Box<dyn Error>> {
    let games = std::env::args().skip(1).collect::<Vec<_>>();
    if games.is_empty() {
        return Err("需指定要检查的游戏，例如 zzz wuwa".into());
    }
    let bundled =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../assets/builtin-core/Packages/XXMI");
    for id in games {
        let game = GameRegistry::global().get(&id).ok_or("未知的游戏")?;
        let core = PackageKind::game_core(game.core_package_name())?;
        let release = core.check_latest(None, None).await?;
        let temp = tempfile::tempdir()?;
        let root = temp.path();
        let shared = root.join("Packages/XXMI");
        std::fs::create_dir_all(&shared)?;
        for file in std::fs::read_dir(&bundled)? {
            let file = file?;
            if file.file_type()?.is_file() {
                std::fs::copy(file.path(), shared.join(file.file_name()))?;
            }
        }
        install_official_package(&release, root, None, None, None, || Ok(())).await?;
        let status = package_status(root, core);
        if !status.ready
            || status.installed_version.as_deref() != Some(release.tag_name.trim_start_matches('v'))
        {
            return Err(format!("安装后状态错误 {status:?}").into());
        }
        let exe = root.join(match id.as_str() {
            "wuwa" => "Wuthering Waves.exe",
            _ => game.default_target_hint(),
        });
        if let Some(client) = liquimod_core::discovery::wuwa_client_path(&exe) {
            std::fs::create_dir_all(client.parent().unwrap())?;
            std::fs::write(client, b"fixture only")?;
        }
        let dir = root.join("3DMigoto");
        init_migoto_workspace_for(&dir, core.name())?;
        let runtime = prepare_managed_runtime_for(root, &exe, MigotoWorkMode::Play, 0, game)?;
        let ini = std::fs::read_to_string(&runtime.d3dx_ini)?;
        if !runtime.runtime_root.join(game.core_include()).is_file()
            || !ini.lines().any(|line| {
                line.trim()
                    .eq_ignore_ascii_case(&format!("include = {}", game.core_include()))
            })
            || !ini.lines().any(|line| {
                line.trim()
                    .eq_ignore_ascii_case(&format!("target = {}", game.default_target_hint()))
            })
            || ini.contains("; Managed by LiquiMod")
        {
            return Err(format!("{} 运行配置与发布包不匹配", core.name()).into());
        }
        println!(
            "{} {} {} verified",
            game.display_name(),
            core.name(),
            release.tag_name
        );
    }
    Ok(())
}
