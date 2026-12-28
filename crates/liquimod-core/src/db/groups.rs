//! 合集允许跨角色和重复收录。外观分区限定同一角色，每个 Mod 同时只属于一个分区。
use super::Database;
use crate::error::{LiquiModError::LibraryChange as Invalid, Result};
use crate::models::ModEntry;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

pub(super) fn init(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS mod_groups (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            name_key TEXT NOT NULL,
            character TEXT NOT NULL,
            UNIQUE(character, name_key)
         );
         CREATE TABLE IF NOT EXISTS group_members (
            group_id INTEGER NOT NULL REFERENCES mod_groups(id) ON DELETE CASCADE,
            mod_id INTEGER NOT NULL REFERENCES mods(id) ON DELETE CASCADE,
            PRIMARY KEY (group_id, mod_id)
         ) WITHOUT ROWID;
         CREATE INDEX IF NOT EXISTS groups_by_mod ON group_members(mod_id);
         CREATE TRIGGER IF NOT EXISTS leave_old_outfit AFTER UPDATE OF character ON mods
           WHEN NEW.character <> OLD.character
         BEGIN
            DELETE FROM group_members WHERE mod_id = NEW.id AND group_id IN
                (SELECT id FROM mod_groups WHERE character <> '' AND character <> NEW.character);
         END;",
    )?;
    Ok(())
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
pub struct ModRef {
    pub id: i64,
    pub character: String,
    pub name: String,
    pub installed_at: i64,
}

impl From<&ModEntry> for ModRef {
    fn from(m: &ModEntry) -> Self {
        Self {
            id: m.id,
            character: m.character.clone(),
            name: m.name.clone(),
            installed_at: m.installed_at,
        }
    }
}

impl ModRef {
    pub fn check(&self, db: &Database) -> Result<ModEntry> {
        let m = db.get_mod(self.id)?;
        if *self != Self::from(&m) {
            return Err(Invalid("Mod 已发生变化，请刷新后重试"));
        }
        Ok(m)
    }
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
pub struct ModGroup {
    pub id: i64,
    pub name: String,
    /// 空字符串表示不限定角色的合集。
    pub character: String,
    pub mod_ids: Vec<i64>,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum GroupEdit {
    Save {
        original: Option<ModGroup>,
        character: String,
        name: String,
        members: Vec<ModRef>,
    },
    Delete {
        original: ModGroup,
    },
}

impl Database {
    pub fn list_groups(&self) -> Result<Vec<ModGroup>> {
        let mut stmt = self.conn.prepare_cached(
            "SELECT g.id,g.name,g.character,m.mod_id FROM mod_groups g
             LEFT JOIN group_members m ON m.group_id = g.id ORDER BY g.character,g.name_key,m.mod_id",
        )?;
        let mut rows = stmt.query([])?;
        let mut list: Vec<ModGroup> = vec![];
        while let Some(row) = rows.next()? {
            let id = row.get(0)?;
            if list.last().is_none_or(|g| g.id != id) {
                list.push(ModGroup {
                    id,
                    name: row.get(1)?,
                    character: row.get(2)?,
                    mod_ids: vec![],
                });
            }
            if let (Some(group), Some(mod_id)) = (list.last_mut(), row.get::<_, Option<i64>>(3)?) {
                group.mod_ids.push(mod_id);
            }
        }
        Ok(list)
    }

    pub fn edit_group(&self, edit: GroupEdit) -> Result<Vec<ModGroup>> {
        let tx = self.conn.unchecked_transaction()?;
        let current = self.list_groups()?;
        let original = match &edit {
            GroupEdit::Save { original, .. } => original.as_ref(),
            GroupEdit::Delete { original } => Some(original),
        };
        if original.is_some_and(|g| !current.contains(g)) {
            return Err(Invalid("分组内容已变化，请重新打开"));
        }
        match edit {
            GroupEdit::Delete { original } => {
                tx.execute("DELETE FROM mod_groups WHERE id=?1", [original.id])?;
            }
            GroupEdit::Save {
                original,
                character,
                name,
                members,
            } => {
                let name = name.trim();
                if name.is_empty()
                    || name.chars().count() > 48
                    || name.chars().any(char::is_control)
                {
                    return Err(Invalid("名称需为 1–48 个字符，不能包含控制字符"));
                }
                if original.as_ref().is_some_and(|g| g.character != character) {
                    return Err(Invalid("不能修改分组所属角色"));
                }
                if original.is_none() && members.is_empty() {
                    return Err(Invalid("请至少选择一个 Mod"));
                }
                let key = name.to_lowercase();
                let editing = original.as_ref().map(|g| g.id);
                if current.iter().any(|g| {
                    Some(g.id) != editing
                        && g.character == character
                        && g.name.to_lowercase() == key
                }) {
                    return Err(Invalid("此范围内已存在同名分组"));
                }
                let occupied: HashSet<i64> = current
                    .iter()
                    .filter(|g| {
                        !character.is_empty() && g.character == character && Some(g.id) != editing
                    })
                    .flat_map(|g| g.mod_ids.iter().copied())
                    .collect();
                let id = if let Some(id) = editing {
                    tx.execute(
                        "UPDATE mod_groups SET name=?1,name_key=?2 WHERE id=?3",
                        params![name, key, id],
                    )?;
                    tx.execute("DELETE FROM group_members WHERE group_id=?1", [id])?;
                    id
                } else {
                    tx.execute(
                        "INSERT INTO mod_groups(name,name_key,character) VALUES(?1,?2,?3)",
                        params![name, key, character],
                    )?;
                    tx.last_insert_rowid()
                };
                let mut attach =
                    tx.prepare_cached("INSERT INTO group_members(group_id,mod_id) VALUES(?1,?2)")?;
                let mut seen = HashSet::new();
                for member in members {
                    if !seen.insert(member.id) {
                        return Err(Invalid("请勿重复选择 Mod"));
                    }
                    if !character.is_empty() && member.character != character {
                        return Err(Invalid("外观分区只能包含同一角色的 Mod"));
                    }
                    if occupied.contains(&member.id) {
                        return Err(Invalid("请先从原外观分区移除此 Mod"));
                    }
                    member.check(self)?;
                    attach.execute([id, member.id])?;
                }
            }
        }
        let groups = self.list_groups()?;
        tx.commit()?;
        Ok(groups)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn save(character: &str, members: Vec<ModRef>, original: Option<ModGroup>) -> GroupEdit {
        GroupEdit::Save {
            name: "试衣间".to_string(),
            character: character.into(),
            members,
            original,
        }
    }
    #[test]
    fn collections_overlap_but_outfits_are_exclusive_and_follow_the_character() {
        let db = Database::open_in_memory().unwrap();
        let a = db.upsert_mod("A", "A1", "mods/A/A1").unwrap();
        let b = db.insert_external_mod("B", "B1", "/missing").unwrap();
        let ma = ModRef::from(&db.get_mod(a).unwrap());
        let mb = ModRef::from(&db.get_mod(b).unwrap());
        db.edit_group(save("", vec![ma.clone(), mb.clone()], None))
            .unwrap();
        assert!(db.edit_group(save("A", vec![mb], None)).is_err());
        let list = db.edit_group(save("A", vec![ma.clone()], None)).unwrap();
        assert_eq!(list.len(), 2);
        let other = GroupEdit::Save {
            original: None,
            name: "外观 2".into(),
            character: "A".into(),
            members: vec![ma],
        };
        assert!(db.edit_group(other).is_err());
        db.reassign_character(a, "B", "mods/B/A1").unwrap();
        let next = db.list_groups().unwrap();
        assert_eq!(next[0].mod_ids, vec![a, b]);
        assert!(next[1].mod_ids.is_empty());
        assert!(db
            .edit_group(GroupEdit::Delete {
                original: list[1].clone()
            })
            .is_err());
        db.remove_mod(b).unwrap();
        assert_eq!(db.list_groups().unwrap()[0].mod_ids, vec![a]);
        db.edit_group(GroupEdit::Delete {
            original: next[1].clone(),
        })
        .unwrap();
        assert!(!db.get_mod(a).unwrap().enabled);
    }

    #[test]
    fn stale_member_does_not_clear_a_group() {
        let db = Database::open_in_memory().unwrap();
        let id = db.upsert_mod("A", "A1", "mods/A/A1").unwrap();
        let stale = ModRef::from(&db.get_mod(id).unwrap());
        let groups = db.edit_group(save("", vec![stale.clone()], None)).unwrap();
        db.rename_mod(id, "A2", "mods/A/A2").unwrap();
        assert!(db
            .edit_group(save("", vec![stale], Some(groups[0].clone())))
            .is_err());
        assert_eq!(db.list_groups().unwrap(), groups);
    }
}
