//! 更新及目录的下载链接只保留在当前会话。来自 WebView 的参数只能选取已审核的记录。
use super::*;
use liquimod_core::online::{self, CancellationToken, Catalog, Download, Offer, Release};
use tauri::ipc::Channel;
use tokio::sync::{RwLock, RwLockReadGuard, RwLockWriteGuard};

#[derive(Default)]
pub struct OnlineState {
    updates: Feed,
    resources: Feed,
}

#[derive(Default)]
struct Feed {
    records: RwLock<Records>,
    job: Mutex<Option<(String, CancellationToken)>>,
}

#[derive(Default)]
struct Records {
    context: Option<LibraryIdentity>,
    offers: Vec<Offer>,
}

impl Feed {
    // 低成本互斥，避免目录被较早的网络响应覆盖，或在正在下载时把凭据换掉。
    fn reserve(&self) -> Result<RwLockWriteGuard<'_, Records>, String> {
        self.records
            .try_write()
            .map_err(|_| "当前下载或请求还未完成".into())
    }

    fn read(&self) -> Result<RwLockReadGuard<'_, Records>, String> {
        self.records
            .try_read()
            .map_err(|_| "请等待目录读取完成".into())
    }

    fn start(&self, id: &str, token: CancellationToken) -> Result<Active<'_>, String> {
        let mut slot = lock_mutex(&self.job, "download")?;
        if slot.is_some() {
            return Err("请等待当前文件下载完成".into());
        }
        *slot = Some((id.to_string(), token));
        Ok(Active(self))
    }

    fn cancel(&self, id: &str) -> Result<(), String> {
        if let Some((active, token)) = &*lock_mutex(&self.job, "download")? {
            if active == id {
                token.cancel();
            }
        }
        Ok(())
    }
}

struct Active<'a>(&'a Feed);
impl Drop for Active<'_> {
    fn drop(&mut self) {
        if let Ok(mut slot) = self.0.job.lock() {
            *slot = None;
        }
    }
}

impl OnlineState {
    fn feed(&self, context: &Option<LibraryIdentity>) -> &Feed {
        if context.is_some() {
            &self.resources
        } else {
            &self.updates
        }
    }
}

impl Records {
    fn offer(&self, context: &Option<LibraryIdentity>, id: &str) -> Result<&Offer, String> {
        if self.context != *context {
            return Err("当前仓库与资源目录不匹配，请重新加载目录".into());
        }
        self.offers
            .iter()
            .find(|offer| offer.id == id)
            .ok_or_else(|| "下载记录已失效，请重新检查版本或读取目录".into())
    }
}

fn main_only(window: &tauri::Window) -> Result<(), String> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("请在主窗口管理下载".into())
    }
}

fn current(state: &AppState, context: Option<&LibraryIdentity>) -> Result<(), String> {
    if let Some(expected) = context {
        let config = lock_mutex(&state.config, "config")?;
        if !expected.matches(&config) {
            return Err("游戏或仓库已切换，请重新加载资源目录".into());
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn check_app_update(
    window: tauri::Window,
    online: tauri::State<'_, OnlineState>,
) -> Result<Release, String> {
    main_only(&window)?;
    let mut records = online.updates.reserve()?;
    let release = online::check_update(env!("CARGO_PKG_VERSION")).await?;
    records.offers = release.files.clone();
    Ok(release)
}

#[tauri::command]
pub async fn load_online_catalog(
    window: tauri::Window,
    state: tauri::State<'_, AppState>,
    online: tauri::State<'_, OnlineState>,
    context: LibraryIdentity,
    address: String,
) -> Result<Catalog, String> {
    main_only(&window)?;
    current(&state, Some(&context))?;
    let mut records = online.resources.reserve()?;
    let catalog = online::load_catalog(&address, &context.game).await?;
    current(&state, Some(&context))?;
    records.offers = catalog.items.iter().map(|item| item.file.clone()).collect();
    records.context = Some(context);
    Ok(catalog)
}

#[tauri::command]
pub async fn download_online_file(
    window: tauri::Window,
    state: tauri::State<'_, AppState>,
    online: tauri::State<'_, OnlineState>,
    context: Option<LibraryIdentity>,
    id: String,
    progress: Channel<u64>,
) -> Result<Download, String> {
    main_only(&window)?;
    current(&state, context.as_ref())?;
    let feed = online.feed(&context);
    let records = feed.read()?;
    let offer = records.offer(&context, &id)?;
    let token = CancellationToken::new();
    let _active = feed.start(&id, token.clone())?;
    let result = online::download(&Config::app_root(), offer, token.clone(), move |bytes| {
        if progress.send(bytes).is_err() {
            token.cancel();
        }
    })
    .await;
    current(&state, context.as_ref())?;
    result
}

#[tauri::command]
pub fn cancel_online_download(
    window: tauri::Window,
    online: tauri::State<'_, OnlineState>,
    id: String,
) -> Result<(), String> {
    main_only(&window)?;
    online.updates.cancel(&id)?;
    online.resources.cancel(&id)
}

#[tauri::command]
pub async fn verify_online_file(
    window: tauri::Window,
    state: tauri::State<'_, AppState>,
    online: tauri::State<'_, OnlineState>,
    context: Option<LibraryIdentity>,
    id: String,
    reveal: bool,
) -> Result<PathBuf, String> {
    main_only(&window)?;
    current(&state, context.as_ref())?;
    if !reveal && context.is_none() {
        return Err("软件更新包只能在文件夹中查看".into());
    }
    let records = online.feed(&context).read()?;
    let offer = records.offer(&context, &id)?;
    let path = online::verify_download(&Config::app_root(), offer).await?;
    current(&state, context.as_ref())?;
    if reveal {
        let selected = path.clone();
        tauri::async_runtime::spawn_blocking(move || {
            tauri_plugin_opener::reveal_item_in_dir(&selected)
                .map_err(|e| format!("无法定位下载文件：{e}"))
        })
        .await
        .map_err(|_| "无法打开文件夹")??;
    }
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catalog_ids_are_scoped_and_only_matching_job_can_cancel() {
        let online = OnlineState::default();
        let feed = &online.resources;
        let context = Some(LibraryIdentity {
            game: "wuwa".into(),
            library_root: "A".into(),
        });
        {
            let mut session = feed.reserve().unwrap();
            assert!(feed.read().is_err());
            session.context = context.clone();
        }
        let records = feed.read().unwrap();
        assert!(feed.reserve().is_err());
        assert!(records.offer(&None, "anything").is_err());
        assert!(records.offer(&context, "anything").is_err());
        let token = CancellationToken::new();
        {
            let _active = feed.start("resource", token.clone()).unwrap();
            assert!(feed.start("another", CancellationToken::new()).is_err());
            feed.cancel("different").unwrap();
            assert!(!token.is_cancelled());
            feed.cancel("resource").unwrap();
            assert!(token.is_cancelled());
        }
        assert!(feed.start("another", CancellationToken::new()).is_ok());
    }
}
