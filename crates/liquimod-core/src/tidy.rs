//! 复用安装预览的有界匹配器。报告只读，外部源、未知文件和已启用项不会自动移动。
use crate::archive::preview::prepare_import;
use crate::db::groups::ModRef;
use crate::error::{LiquiModError::LibraryChange as Invalid, Result};
use crate::games::Game;
use crate::library::Library;
use crate::managed_path::{checked, original};
use crate::models::{ModEntry, ModStorageKind};
use crate::paths::{is_valid_segment, LibraryLayout};
use crate::safe_path::is_link;
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;

#[derive(Debug, Serialize)]
pub struct TidyReport {
    pub reviewed: usize,
    pub external: usize,
    pub suggestions: Vec<Suggestion>,
    pub notices: Vec<Notice>,
    pub omitted: usize,
}

#[derive(Debug, Serialize)]
pub struct Notice {
    pub path: String,
    pub reason: String,
}

#[derive(Debug, Serialize)]
pub struct Suggestion {
    pub change: Placement,
    pub keyword: String,
    pub blocked: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct Placement {
    pub entry: ModRef,
    pub stamp: String,
    pub destination: String,
    pub category_id: Option<i64>,
}

impl TidyReport {
    fn notice(&mut self, path: String, reason: &str) {
        if self.notices.len() < 1000 {
            self.notices.push(Notice {
                path,
                reason: reason.to_owned(),
            });
        } else {
            self.omitted += 1;
        }
    }

    fn inspect_loose(&mut self, root: &Path, scope: &Path) -> Result<()> {
        let dir = checked(root, scope)?;
        for e in fs::read_dir(dir)? {
            let e = e?;
            let name = e.file_name();
            let path = scope.join(&name);
            let meta = fs::symlink_metadata(e.path())?;
            if is_link(&meta) || !name.to_str().is_some_and(is_valid_segment) {
                self.notice(path.display().to_string(), "已跳过链接或异常路径");
            } else if !meta.is_dir() {
                self.notice(path.display().to_string(), "散落文件，需手动核对");
            } else if scope == Path::new("mods") {
                self.inspect_loose(root, &path)?;
            }
        }
        Ok(())
    }
}

fn inspect(layout: &LibraryLayout, m: &ModEntry, game: &dyn Game) -> Result<Option<Suggestion>> {
    let dir = original(layout, m)?;
    if !dir.is_dir() {
        return Err(Invalid("目录缺失，请重新扫描"));
    }
    let (_, review) =
        prepare_import(&dir, None, vec![], Some(game))?.ok_or(Invalid("无法分析目录"))?;
    if review.candidates.is_empty() || review.candidates.iter().any(|c| c.target == m.character) {
        return Ok(None);
    }
    if review.candidates.len() != 1 {
        return Err(Invalid("匹配多个角色或武器，请手动核对"));
    }
    let best = &review.candidates[0];
    let target = Path::new("mods").join(&best.target).join(&m.name);
    let blocked = if m.enabled {
        Some("请先停用该 Mod")
    } else if m.category_id.is_some() {
        Some("保留已有分类，请在详情中手动调整")
    } else if game.category_kind_for_target(&best.target).is_some() {
        Some("需同时调整分类，请在详情中核对")
    } else if checked(&layout.root, &target)?.try_exists()? {
        Some("目标已存在同名目录")
    } else {
        None
    };
    Ok(Some(Suggestion {
        change: Placement {
            entry: m.into(),
            stamp: review.stamp,
            destination: best.target.clone(),
            category_id: m.category_id,
        },
        keyword: best.keyword.clone(),
        blocked: blocked.map(str::to_owned),
    }))
}

pub fn review(layout: &LibraryLayout, mods: &[ModEntry], game: &dyn Game) -> Result<TidyReport> {
    let mut result = TidyReport {
        reviewed: 0,
        external: 0,
        suggestions: vec![],
        notices: vec![],
        omitted: 0,
    };
    result.inspect_loose(&layout.root, Path::new("mods"))?;
    let managed = mods
        .iter()
        .filter(|m| m.storage_kind == ModStorageKind::Managed)
        .collect::<Vec<_>>();
    result.external = mods.len() - managed.len();
    result.reviewed = managed.len();
    let checks: Vec<_> = managed
        .par_iter()
        .map(|entry| inspect(layout, entry, game))
        .collect();
    for (entry, report) in managed.into_iter().zip(checks) {
        match report {
            Ok(Some(s)) => result.suggestions.push(s),
            Ok(None) => (),
            Err(e) => result.notice(
                format!("mods/{}/{}", entry.character, entry.name),
                &e.to_string(),
            ),
        }
    }
    result.notices.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(result)
}

pub fn apply(lib: &Library, game: &dyn Game, change: &Placement) -> Result<()> {
    let m = change.entry.check(&lib.db)?;
    if m.storage_kind != ModStorageKind::Managed
        || m.enabled
        || m.category_id.is_some()
        || m.category_id != change.category_id
    {
        return Err(Invalid("Mod 已变化或当前不允许整理，请重新扫描"));
    }
    let current = inspect(&lib.layout, &m, game)?.ok_or(Invalid("建议已失效，请重新分析"))?;
    if current.blocked.is_some()
        || current.change.stamp != change.stamp
        || current.change.destination != change.destination
    {
        return Err(Invalid("来源或目标已变化，请重新分析"));
    }
    lib.reassign_character(m.id, &change.destination)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::games::adapter;

    #[test]
    fn report_is_read_only_and_rechecks_placement_before_moving() {
        let temp = tempfile::tempdir().unwrap();
        let lib = Library::init(temp.path()).unwrap();
        let dir = lib.layout.mod_dir("Bailu", "夏日");
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("mod.ini"), "[Key]\n; Firefly").unwrap();
        let outside = lib.layout.mods_root().join("readme.txt");
        fs::write(&outside, b"keep").unwrap();
        fs::write(dir.parent().unwrap().join("unused.ini"), b"loose").unwrap();
        let id = lib.scan().unwrap()[0].id;
        lib.db
            .insert_external_mod("Bailu", "offline", "Z:/not-here")
            .unwrap();
        let scan = || review(&lib.layout, &lib.list().unwrap(), adapter("hsr")).unwrap();
        let mut report = scan();
        assert_eq!(report.external, 1);
        assert_eq!(report.notices.len(), 2);
        assert_eq!(report.reviewed, 1);
        let item = report.suggestions.pop().unwrap();
        assert_eq!(item.change.destination, "Firefly");
        assert!(dir.is_dir());
        fs::write(dir.join("mod.ini"), "; Firefly changed").unwrap();
        assert!(apply(&lib, adapter("hsr"), &item.change).is_err());
        let next = scan().suggestions.pop().unwrap().change;
        lib.db.set_enabled(id, true).unwrap();
        assert!(apply(&lib, adapter("hsr"), &next).is_err());
        lib.db.set_enabled(id, false).unwrap();
        apply(&lib, adapter("hsr"), &next).unwrap();
        assert_eq!(lib.db.get_mod(id).unwrap().character, "Firefly");
        assert_eq!(fs::read(outside).unwrap(), b"keep");
        assert!(scan().suggestions.is_empty());
    }

    #[test]
    fn classified_mods_and_unindexed_targets_are_protected() {
        let temp = tempfile::tempdir().unwrap();
        let lib = Library::init(temp.path()).unwrap();
        let src = lib.layout.mod_dir("Kafka", "Summer");
        fs::create_dir_all(&src).unwrap();
        fs::write(src.join("mod.ini"), "Firefly").unwrap();
        let m = lib.scan().unwrap().pop().unwrap();
        let target = lib.layout.mod_dir("Firefly", "Summer");
        let change = inspect(&lib.layout, &m, adapter("hsr"))
            .unwrap()
            .unwrap()
            .change;
        let c = lib.db.create_category("手工归属").unwrap();
        lib.db.set_mod_category(m.id, Some(c)).unwrap();
        assert!(apply(&lib, adapter("hsr"), &change).is_err());
        lib.db.set_mod_category(m.id, None).unwrap();
        fs::create_dir_all(&target).unwrap();
        assert!(apply(&lib, adapter("hsr"), &change).is_err());
        assert!(target.is_dir() && src.is_dir());
    }
}
