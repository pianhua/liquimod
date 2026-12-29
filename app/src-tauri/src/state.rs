use crate::config::Config;
use liquimod_core::library::Library;
use liquimod_core::refresh::{GameWatchdog, RefreshClient};
use liquimod_core::watch::LibraryWatcher;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::{atomic::AtomicBool, Arc, Mutex, MutexGuard};

/// Lock an application-state mutex without turning poisoning into a process panic.
///
/// A poisoned state is not silently recovered: callers receive a contextual error and
/// can stop the current command or lifecycle action before using potentially partial data.
pub(crate) fn lock_mutex<'a, T>(
    mutex: &'a Mutex<T>,
    name: &str,
) -> Result<MutexGuard<'a, T>, String> {
    mutex
        .lock()
        .map_err(|_| format!("应用状态锁 {name} 已损坏，请重启应用"))
}

/// Application state lock ordering:
///
/// * atomics do not participate in lock ordering;
/// * when configuration and Library are both needed, use Config → Library;
/// * prefer copying configuration values and releasing Config before locking Library;
/// * never acquire Config while holding Library (or watcher/watchdog/refresh/deferred-cleanup);
/// * do not hold a state guard across `.await`, process/UAC, network, or long filesystem work.
pub struct AppState {
    pub config: Arc<Mutex<Config>>,
    pub config_path: PathBuf,
    pub library: Arc<Mutex<Library>>,
    /// 目录监控；mods_dir 变更时整体替换（旧实例 Drop 即停）。
    pub watcher: Mutex<Option<LibraryWatcher>>,
    /// 提权 helper 管道（Arc 便于跨线程移动）；持有即 helper 存活。
    pub refresh: Arc<Mutex<Option<RefreshClient>>>,
    /// 游戏进程状态看门狗；配置的游戏路径变化时整体替换。
    pub game_watchdog: Mutex<Option<GameWatchdog>>,
    /// 最近一次看门狗状态，供 IPC 快速读取。
    pub game_running: Arc<AtomicBool>,
    /// 防止启动注入期间重入模组启动或阻塞 F10 管道请求。
    pub launch_in_progress: Arc<AtomicBool>,
    /// 游戏运行期拆除 Junction 后待清理的运行副本。
    pub deferred_runtime_cleanup: Arc<Mutex<HashSet<i64>>>,
}

impl AppState {
    /// 启动：读配置 → 打开（或初始化）库。
    pub fn bootstrap() -> Result<Self, String> {
        let config_path = Config::config_path();
        let mut config = Config::load();
        if !Config::is_supported_game(&config.active_game) {
            config.active_game = "hsr".into();
        }
        config.check_library_location(&Config::config_root(&config_path), &config.library_root)?;
        initialize_game_runtime_dirs(&config);

        let preferred_root = config.library_root.clone();
        let categories = liquimod_core::games::adapter(&config.active_game).fixed_categories();
        let preferred_error = match Library::open_for(&preferred_root, categories)
            .or_else(|_| Library::init_for(&preferred_root, categories))
        {
            Ok(library) => {
                if let Err(error) = config.save_to(&config_path) {
                    tracing::warn!("saving configuration during bootstrap failed: {error}");
                }
                return Ok(Self {
                    config_path,
                    config: Arc::new(Mutex::new(config)),
                    library: Arc::new(Mutex::new(library)),
                    watcher: Mutex::new(None),
                    refresh: Arc::new(Mutex::new(None)),
                    game_watchdog: Mutex::new(None),
                    game_running: Arc::new(AtomicBool::new(false)),
                    launch_in_progress: Arc::new(AtomicBool::new(false)),
                    deferred_runtime_cleanup: Arc::new(Mutex::new(HashSet::new())),
                });
            }
            Err(error) => error,
        };

        let fallback_base = config_path
            .parent()
            .map(Path::to_path_buf)
            .unwrap_or_else(|| PathBuf::from("."));
        let fallback = Config::game_data_root(&fallback_base, &config.active_game).join("Library");
        config.check_library_location(&fallback_base, &fallback)?;
        config.library_root = fallback.clone();
        initialize_game_runtime_dirs(&config);
        let library = Library::open_for(&fallback, categories)
            .or_else(|_| Library::init_for(&fallback, categories));
        let library = match library {
            Ok(library) => library,
            Err(fallback_error) => {
                return Err(format!(
                    "无法打开 Mod 库：首选路径 {} 失败：{preferred_error}；fallback 路径 {} 失败：{fallback_error}",
                    preferred_root.display(),
                    fallback.display()
                ));
            }
        };
        if let Err(error) = config.save_to(&config_path) {
            tracing::warn!("saving fallback configuration during bootstrap failed: {error}");
        }
        Ok(Self {
            config_path,
            config: Arc::new(Mutex::new(config)),
            library: Arc::new(Mutex::new(library)),
            watcher: Mutex::new(None),
            refresh: Arc::new(Mutex::new(None)),
            game_watchdog: Mutex::new(None),
            game_running: Arc::new(AtomicBool::new(false)),
            launch_in_progress: Arc::new(AtomicBool::new(false)),
            deferred_runtime_cleanup: Arc::new(Mutex::new(HashSet::new())),
        })
    }
}

/// 为当前活跃游戏准备托管数据目录、核心包、3DMigoto 工作区与云端资产根。
pub(crate) fn initialize_game_runtime_dirs(config: &Config) {
    let game = liquimod_core::games::adapter(&config.active_game);
    if !config.has_runtime() {
        return;
    }
    let data_root = config.data_root();
    match liquimod_core::migoto_sync::seed_bundled_packages_for(
        &data_root,
        game.core_package_name(),
    ) {
        Ok(count) if count > 0 => tracing::info!(
            "seeded {count} bundled core package(s) for {}",
            config.active_game
        ),
        Ok(_) => {}
        Err(error) => tracing::warn!("bundled core package seeding failed: {error}"),
    }
    if let Err(error) = liquimod_core::migoto_sync::init_migoto_workspace_for(
        &config.managed_migoto_dir(),
        game.core_package_name(),
    ) {
        tracing::warn!("managed 3Dmigoto workspace initialization failed: {error}");
    }
    let asset_root = data_root.join("GameAssets");
    if let Err(error) = std::fs::create_dir_all(&asset_root) {
        tracing::warn!("creating GameAssets directory failed: {error}");
    }
    liquimod_core::games::set_asset_root_for(&config.active_game, asset_root);
    game.reload();
}
