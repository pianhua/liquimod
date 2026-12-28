//! 独立于 INI 的本地按键别名。按 Mod、段名和原始组合键定位。
use super::{groups::ModRef, Database};
use crate::d3d::{scan_key_details, ModKeyBinding};
use crate::error::{LiquiModError::LibraryChange as Invalid, Result};
use crate::{
    library::Library,
    managed_path,
    models::{ModEntry, ModStorageKind},
};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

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
    pub alias: Option<String>,
}

pub struct KeySource {
    pub entry: ModEntry,
    layout: crate::paths::LibraryLayout,
    aliases: Vec<KeyAlias>,
}

impl KeySource {
    pub fn read(&self) -> (Vec<NamedKey>, bool) {
        let Ok(dir) = self.resolve() else {
            return (vec![], true);
        };
        let (keys, partial) = scan_key_details(&dir);
        let names: std::collections::HashMap<_, _> = self
            .aliases
            .iter()
            .map(|x| ((&x.section, &x.key), &x.alias))
            .collect();
        let named = keys
            .into_iter()
            .map(|binding| {
                let alias = names
                    .get(&(&binding.section, &binding.key))
                    .map(|x| (*x).clone());
                NamedKey { binding, alias }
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
            layout: self.layout.clone(),
            aliases: self.db.key_aliases(m.id)?,
        })
    }

    pub fn edit_key_alias(&self, target: &ModRef, mut item: KeyAlias) -> Result<()> {
        item.alias = item.alias.trim().to_string();
        if item.alias.chars().count() > 48
            || item.alias.chars().any(char::is_control)
            || item.section.len() > 4096
            || item.key.len() > 4096
        {
            return Err(Invalid("别名最多 48 个字符且不能换行"));
        }
        let source = self.key_source(&target.check(&self.db)?)?;
        if !source
            .read()
            .0
            .iter()
            .any(|k| k.binding.key == item.key && k.binding.section == item.section)
        {
            return Err(Invalid("按键已变化或源不可用，请重新读取"));
        }
        self.db.store_key_alias(target.id, &item)
    }
}

impl Database {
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

#[cfg(test)]
mod tests {
    use super::*;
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
