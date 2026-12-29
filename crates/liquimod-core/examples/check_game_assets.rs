//! 按需验证实际图鉴清单、增量同步和本地合并。只使用临时目录。
//! cargo run -p liquimod-core --example check_game_assets -- zzz wuwa

use liquimod_core::{
    assets_sync::AssetSyncService,
    games::{set_asset_root_for, GameRegistry},
};
use std::error::Error;

#[tokio::main]
async fn main() -> Result<(), Box<dyn Error>> {
    let ids = std::env::args().skip(1).collect::<Vec<_>>();
    if ids.is_empty() {
        return Err("请指定要核对的游戏".into());
    }
    let temp = tempfile::tempdir()?;
    let root = temp.path();
    let service = AssetSyncService::with_root(root.to_owned());
    for id in ids {
        let game = GameRegistry::global().get(&id).ok_or("未知游戏")?;
        let key = game.asset_key();
        let builtin = game.characters();
        set_asset_root_for(&id, root.to_owned());
        let result = service.sync(Some(key), None).await?;
        game.reload();
        let list = game.characters();
        let portraits = list
            .iter()
            .filter(|c| {
                !c.image.is_empty()
                    && root
                        .join(key)
                        .join("Images/Characters")
                        .join(&c.image)
                        .is_file()
            })
            .count();
        println!(
            "{key} {} downloaded {} files, {}/{} portraits available",
            result.version,
            result.downloaded_count,
            portraits,
            list.len()
        );
        if matches!(id.as_str(), "zzz" | "wuwa")
            && builtin.iter().any(|old| {
                !list.iter().any(|new| {
                    new.internal_name == old.internal_name && new.display_name == old.display_name
                })
            })
        {
            return Err("同步后丢失内置角色或原有显示名".into());
        }
        if portraits == 0
            || service.local_version_for(key).await.as_deref() != Some(&result.version)
            || service.check_for_updates(Some(key)).await?.is_some()
        {
            return Err("同步后本地图鉴不完整或仍需更新".into());
        }
        let path = root.join(key).join("characters.json");
        std::fs::write(&path, b"partial")?;
        let repair = service.sync(Some(key), None).await?;
        if repair.downloaded_count != 1
            || repair.deleted_count != 0
            || service.local_version_for(key).await.is_none()
        {
            return Err("图鉴增量修复未达到预期".into());
        }
        println!("{key} incremental repair passed");
    }
    Ok(())
}
