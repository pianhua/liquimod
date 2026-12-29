//! 独立于 INI 的本地按键别名。按 Mod、段名和原始组合键定位。
use super::{groups::ModRef, Database};
use crate::d3d::{scan_key_details, ModKeyBinding};
use crate::error::{LiquiModError::LibraryChange as Invalid, Result};
use crate::{
    library::Library,
    managed_path,
    models::{ModEntry, ModStorageKind},
};
use rayon::prelude::*;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::{collections::HashMap, path::PathBuf, sync::Arc};

pub(super) fn init(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS key_aliases (
            mod_id INTEGER NOT NULL REFERENCES mods(id) ON DELETE CASCADE,
            section TEXT NOT NULL,
            binding TEXT NOT NULL,
            alias TEXT NOT NULL,
            PRIMARY KEY (mod_id, section, binding)
        ) WITHOUT ROWID;",
    )?;
    Ok(())
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct KeyAlias {
    pub section: String,
    pub key: String,
    pub alias: String,
}

#[derive(Debug, Serialize)]
pub struct NamedKey {
    #[serde(flatten)]
    pub binding: ModKeyBinding,
    /// 仅有回退键时也要有稳定的别名标识，避免同段的多个回退键互相覆盖。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub alias_key: Option<String>,
    pub alias: Option<String>,
}

pub struct KeySource {
    pub entry: ModEntry,
    layout: Arc<crate::paths::LibraryLayout>,
    aliases: Vec<KeyAlias>,
}

impl KeySource {
    pub fn read(&self) -> (Vec<NamedKey>, bool) {
        let Ok(dir) = self.resolve() else {
            return (vec![], true);
        };
        let (keys, partial) = scan_key_details(&dir);
        let names: HashMap<_, _> = self
            .aliases
            .iter()
            .map(|x| ((x.section.as_str(), x.key.as_str()), &x.alias))
            .collect();
        let named = keys
            .into_iter()
            .map(|binding| {
                let alias_key = binding
                    .key
                    .is_empty()
                    .then(|| format!("back:{}", binding.back.as_deref().unwrap_or_default()));
                let id = alias_key.as_deref().unwrap_or(&binding.key);
                let alias = names
                    .get(&(binding.section.as_str(), id))
                    .map(|x| (*x).clone());
                NamedKey {
                    binding,
                    alias_key,
                    alias,
                }
            })
            .collect();
        (named, partial)
    }
    fn resolve(&self) -> Result<PathBuf> {
        let m = &self.entry;
        let dir = match m.storage_kind {
            ModStorageKind::Managed => managed_path::original(&self.layout, m)?,
            ModStorageKind::External => {
                let source = m
                    .source_path
                    .as_ref()
                    .map(PathBuf::from)
                    .filter(|x| x.is_absolute())
                    .ok_or(Invalid("外部源已离线"))?;
                if !managed_path::exists(&source)? || source.canonicalize()? != source {
                    return Err(Invalid("外部源路径已发生变化"));
                }
                source
            }
        };
        Ok(dir)
    }
}

impl Library {
    pub fn key_source(&self, m: &ModEntry) -> Result<KeySource> {
        Ok(KeySource {
            entry: m.clone(),
            layout: Arc::new(self.layout.clone()),
            aliases: self.db.key_aliases(m.id)?,
        })
    }

    /// 两次查询取出整库快照。调用者释放库锁后再读取文件。
    pub fn key_sources(&self) -> Result<Vec<KeySource>> {
        let entries = self.db.list_mods()?;
        let mut aliases = self.db.all_key_aliases()?;
        let layout = Arc::new(self.layout.clone());
        Ok(entries
            .into_iter()
            .map(|entry| KeySource {
                aliases: aliases.remove(&entry.id).unwrap_or_default(),
                entry,
                layout: Arc::clone(&layout),
            })
            .collect())
    }

    pub fn edit_key_alias(&self, target: &ModRef, mut item: KeyAlias) -> Result<()> {
        item.alias = item.alias.trim().to_string();
        if item.alias.chars().count() > 48
            || item.alias.chars().any(char::is_control)
            || item.section.len() > 4096
            || item.key.len() > 4096 + "back:".len()
        {
            return Err(Invalid("别名最多 48 个字符且不能换行"));
        }
        let source = self.key_source(&target.check(&self.db)?)?;
        if !source.read().0.iter().any(|k| {
            k.alias_key.as_deref().unwrap_or(&k.binding.key) == item.key
                && k.binding.section == item.section
        }) {
            return Err(Invalid("按键已变化或源不可用，请重新读取"));
        }
        self.db.store_key_alias(target.id, &item)
    }
}

impl Database {
    fn all_key_aliases(&self) -> Result<HashMap<i64, Vec<KeyAlias>>> {
        let mut statement = self
            .conn
            .prepare_cached("SELECT mod_id,section,binding,alias FROM key_aliases")?;
        let mut rows = statement.query([])?;
        let mut aliases = HashMap::<i64, Vec<KeyAlias>>::new();
        while let Some(r) = rows.next()? {
            aliases.entry(r.get(0)?).or_default().push(KeyAlias {
                section: r.get(1)?,
                key: r.get(2)?,
                alias: r.get(3)?,
            });
        }
        Ok(aliases)
    }

    pub(super) fn key_aliases(&self, id: i64) -> Result<Vec<KeyAlias>> {
        let mut q = self
            .conn
            .prepare_cached("SELECT section,binding,alias FROM key_aliases WHERE mod_id=?1")?;
        let rows = q.query_map([id], |r| {
            Ok(KeyAlias {
                section: r.get(0)?,
                key: r.get(1)?,
                alias: r.get(2)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub(super) fn store_key_alias(&self, id: i64, item: &KeyAlias) -> Result<()> {
        if item.alias.is_empty() {
            self.conn.execute(
                "DELETE FROM key_aliases WHERE mod_id=?1 AND section=?2 AND binding=?3",
                params![id, item.section, item.key],
            )?;
        } else {
            self.conn.execute(
                "INSERT INTO key_aliases(mod_id,section,binding,alias) VALUES(?1,?2,?3,?4)
                 ON CONFLICT(mod_id,section,binding) DO UPDATE SET alias=excluded.alias",
                params![id, item.section, item.key, item.alias],
            )?;
        }
        Ok(())
    }
}

#[derive(Serialize)]
pub struct KeyRow {
    pub entry: ModRef,
    pub enabled: bool,
    pub category_id: Option<i64>,
    pub storage_kind: &'static str,
    pub keys: Vec<NamedKey>,
}

#[derive(Default, Serialize)]
pub struct KeyReport {
    pub rows: Vec<KeyRow>,
    pub checked: usize,
    pub partial: usize,
    pub truncated: bool,
}

/// 限制并行读取量。按原有库顺序合并批次，达到上限时保留末项能显示的部分。
pub fn scan_key_sources(sources: &[KeySource]) -> KeyReport {
    scan_limited(sources, 12_000)
}

fn scan_limited(sources: &[KeySource], limit: usize) -> KeyReport {
    let mut report = KeyReport::default();
    let mut remaining = limit;
    for batch in sources.chunks(4) {
        let results: Vec<_> = batch.par_iter().map(KeySource::read).collect();
        for (source, (mut keys, partial)) in batch.iter().zip(results) {
            report.checked += 1;
            report.partial += usize::from(partial);
            if keys.len() > remaining {
                keys.truncate(remaining);
                report.truncated = true;
            }
            remaining -= keys.len();
            if !keys.is_empty() {
                report.rows.push(KeyRow {
                    entry: (&source.entry).into(),
                    enabled: source.entry.enabled,
                    category_id: source.entry.category_id,
                    storage_kind: source.entry.storage_kind.as_str(),
                    keys,
                });
            }
            if report.truncated {
                return report;
            }
        }
    }
    report
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bulk_scan_keeps_aliases_local_and_the_last_partial_row() {
        let tmp = tempfile::tempdir().unwrap();
        let lib = Library::init(tmp.path()).unwrap();
        for name in ["One", "Two", "Three", "Four", "Five"] {
            let dir = lib.layout.mod_dir("Anby", name);
            std::fs::create_dir_all(&dir).unwrap();
            std::fs::write(
                dir.join("key.ini"),
                "[KeySwap]\nkey = F\nback = Q\nback = E\n",
            )
            .unwrap();
        }
        lib.scan().unwrap();
        let mods = lib.db.list_mods().unwrap();
        for (i, m) in mods.iter().enumerate() {
            lib.edit_key_alias(
                &m.into(),
                KeyAlias {
                    section: "KeySwap".into(),
                    key: "back:E".into(),
                    alias: format!("回退 {i}"),
                },
            )
            .unwrap();
        }
        let sources = lib.key_sources().unwrap();
        let report = scan_limited(&sources, 9);
        assert_eq!(
            (report.checked, report.partial, report.truncated),
            (5, 0, true)
        );
        assert_eq!(report.rows.last().unwrap().keys.len(), 1);
        let all = scan_limited(&sources, 10);
        assert!(!all.truncated);
        for (i, row) in all.rows.iter().enumerate() {
            assert_eq!(row.entry.id, mods[i].id);
            assert!(row.keys[0].alias.is_none());
            assert_eq!(row.keys[1].alias, Some(format!("回退 {i}")));
        }
        std::fs::remove_file(lib.layout.mod_dir("Anby", "One").join("key.ini")).unwrap();
        std::fs::remove_dir(lib.layout.mod_dir("Anby", "One")).unwrap();
        let report = scan_key_sources(&sources);
        assert_eq!(
            (report.checked, report.partial, report.rows.len()),
            (5, 1, 4)
        );
    }

    #[test]
    fn aliases_survive_recovery_and_do_not_touch_ini() {
        let tmp = tempfile::tempdir().unwrap();
        let lib = Library::init(tmp.path()).unwrap();
        let dir = lib.layout.mod_dir("A", "B");
        std::fs::create_dir_all(&dir).unwrap();
        let ini = dir.join("key.ini");
        let data = "\u{feff}[KeyHat]\r\nkey = VK_H\r\nback = VK_SHIFT VK_H\r\n";
        std::fs::write(&ini, data).unwrap();
        let entry = lib.scan().unwrap().pop().unwrap();
        let target = ModRef::from(&entry);
        let read = || lib.key_source(&entry).unwrap().read().0.remove(0).alias;
        let save = |s: &str| {
            lib.edit_key_alias(
                &target,
                KeyAlias {
                    section: "KeyHat".into(),
                    key: "VK_H".into(),
                    alias: s.into(),
                },
            )
        };
        assert!(save("a\nb").is_err());
        assert!(save(&"帽".repeat(49)).is_err());
        save(" 帽子 ").unwrap();
        assert_eq!(read().as_deref(), Some("帽子"));
        lib.recycle_mod(entry.id).unwrap();
        assert!(lib.db.key_aliases(entry.id).unwrap().is_empty());
        lib.restore_mod(&lib.list_bin().unwrap()[0].token).unwrap();
        assert_eq!(read().as_deref(), Some("帽子"));
        save("").unwrap();
        assert_eq!(read(), None);
        assert_eq!(std::fs::read_to_string(&ini).unwrap(), data);
        std::fs::write(&ini, "[KeyHat]\nkey = VK_P").unwrap();
        assert!(save("无效").is_err());
        assert_eq!(read(), None);
    }
}
