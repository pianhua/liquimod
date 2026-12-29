//! 标签是独立于分类的仓库元数据。标签只关联已存在的 Mod，不访问来源目录。
use super::Database;
use crate::error::{LiquiModError::Tag as TagError, Result};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct Tag {
    pub id: i64,
    pub name: String,
    pub mod_ids: Vec<i64>,
}

#[derive(Debug, Deserialize)]
pub struct TagTarget {
    pub id: i64,
    pub name: String,
    pub installed_at: i64,
}

/// 批量编辑传增量，未触碰的部分勾选项维持原状。新建与分配在一次事务内完成。
#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum TagEdit {
    Create {
        name: String,
    },
    Rename {
        id: i64,
        before: String,
        name: String,
    },
    Delete {
        id: i64,
        before: String,
        mod_ids: Vec<i64>,
    },
    Assign {
        mods: Vec<TagTarget>,
        add: Vec<i64>,
        remove: Vec<i64>,
        create: Vec<String>,
    },
}

const TAG_CHANGED: &str = "标签已变更，请刷新后重试";
const MOD_CHANGED: &str = "选中的 Mod 已变更，请重新选择";

impl Database {
    pub fn list_tags(&self) -> Result<Vec<Tag>> {
        list(&self.conn)
    }

    pub fn edit_tags(&self, edit: TagEdit) -> Result<Vec<Tag>> {
        let tx = self.conn.unchecked_transaction()?;
        match edit {
            TagEdit::Create { name } => {
                create_tag(&tx, &name)?;
            }
            TagEdit::Rename { id, before, name } => {
                let (name, key) = validated_name(&tx, &name, Some(id))?;
                let changed = tx.execute(
                    "UPDATE tags SET name = ?1, name_key = ?2 WHERE id = ?3 AND name = ?4",
                    params![name, key, id, before],
                )?;
                if changed != 1 {
                    return Err(TagError(TAG_CHANGED));
                }
            }
            TagEdit::Delete {
                id,
                before,
                mod_ids,
            } => {
                // 即便数量相同，确认期间关联对象变化也不能沿用上一次的删除确认。
                let members = tx
                    .prepare("SELECT mod_id FROM mod_tags WHERE tag_id = ?1 ORDER BY mod_id")?
                    .query_map([id], |r| r.get::<_, i64>(0))?
                    .collect::<rusqlite::Result<Vec<_>>>()?;
                if members != mod_ids
                    || tx.execute(
                        "DELETE FROM tags WHERE id = ?1 AND name = ?2",
                        params![id, before],
                    )? != 1
                {
                    return Err(TagError(TAG_CHANGED));
                }
            }
            TagEdit::Assign {
                mods,
                add,
                remove,
                create,
            } => {
                assign(&tx, mods, add, remove, create)?;
            }
        }
        let result = list(&tx)?;
        tx.commit()?;
        Ok(result)
    }
}

fn list(conn: &Connection) -> Result<Vec<Tag>> {
    let mut stmt = conn.prepare_cached(
        "SELECT t.id, t.name, mt.mod_id
         FROM tags t LEFT JOIN mod_tags mt ON mt.tag_id = t.id
         ORDER BY t.name_key, mt.mod_id",
    )?;
    let mut rows = stmt.query([])?;
    let mut tags: Vec<Tag> = Vec::new();
    while let Some(row) = rows.next()? {
        let id = row.get(0)?;
        if tags.last().is_none_or(|tag| tag.id != id) {
            tags.push(Tag {
                id,
                name: row.get(1)?,
                mod_ids: Vec::new(),
            });
        }
        if let (Some(tag), Some(mod_id)) = (tags.last_mut(), row.get::<_, Option<i64>>(2)?) {
            tag.mod_ids.push(mod_id);
        }
    }
    Ok(tags)
}

fn validated_name<'a>(
    conn: &Connection,
    input: &'a str,
    except: Option<i64>,
) -> Result<(&'a str, String)> {
    let name = input.trim();
    if name.is_empty() || name.chars().count() > 24 || name.chars().any(char::is_control) {
        return Err(TagError("标签名需为 1–24 个字符，不能包含换行或控制字符"));
    }
    let key = name.to_lowercase();
    let existing = conn
        .query_row("SELECT id FROM tags WHERE name_key = ?1", [&key], |r| {
            r.get::<_, i64>(0)
        })
        .optional()?;
    if existing.is_some() && existing != except {
        return Err(TagError("该标签名已存在"));
    }
    Ok((name, key))
}

fn create_tag(conn: &Connection, input: &str) -> Result<i64> {
    let (name, key) = validated_name(conn, input, None)?;
    conn.execute(
        "INSERT INTO tags(name, name_key) VALUES (?1, ?2)",
        params![name, key],
    )?;
    Ok(conn.last_insert_rowid())
}

fn assign(
    conn: &Connection,
    mods: Vec<TagTarget>,
    add: Vec<i64>,
    remove: Vec<i64>,
    create: Vec<String>,
) -> Result<()> {
    if mods.is_empty() {
        return Err(TagError("请先选择 Mod"));
    }
    let mut add: BTreeSet<i64> = add.into_iter().collect();
    let remove: BTreeSet<i64> = remove.into_iter().collect();
    if !add.is_disjoint(&remove) {
        return Err(TagError("同一标签不能同时添加和移除"));
    }
    let mut known_tag = conn.prepare_cached("SELECT EXISTS(SELECT 1 FROM tags WHERE id = ?1)")?;
    for id in add.iter().chain(&remove) {
        if !known_tag.query_row([id], |r| r.get::<_, bool>(0))? {
            return Err(TagError(TAG_CHANGED));
        }
    }
    for name in create {
        add.insert(create_tag(conn, &name)?);
    }
    let mut known_mod = conn.prepare_cached(
        "SELECT EXISTS(SELECT 1 FROM mods WHERE id = ?1 AND name = ?2 AND installed_at = ?3)",
    )?;
    let mut attach = conn.prepare_cached(
        "INSERT INTO mod_tags(mod_id,tag_id) VALUES (?1,?2) ON CONFLICT(mod_id,tag_id) DO NOTHING",
    )?;
    let mut detach =
        conn.prepare_cached("DELETE FROM mod_tags WHERE mod_id = ?1 AND tag_id = ?2")?;
    for target in mods {
        // SQLite 可能复用被删除的最大 rowid，不能只按过期 ID 更新。
        if !known_mod.query_row(params![target.id, target.name, target.installed_at], |r| {
            r.get::<_, bool>(0)
        })? {
            return Err(TagError(MOD_CHANGED));
        }
        for id in &remove {
            detach.execute([target.id, *id])?;
        }
        for id in &add {
            attach.execute([target.id, *id])?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn target(db: &Database, id: i64) -> TagTarget {
        let m = db.get_mod(id).unwrap();
        TagTarget {
            id,
            name: m.name,
            installed_at: m.installed_at,
        }
    }

    fn assign_to(
        db: &Database,
        ids: &[i64],
        add: &[i64],
        remove: &[i64],
        create: &[&str],
    ) -> TagEdit {
        TagEdit::Assign {
            mods: ids.iter().map(|id| target(db, *id)).collect(),
            add: add.to_owned(),
            remove: remove.to_owned(),
            create: create.iter().map(|s| s.to_string()).collect(),
        }
    }

    #[test]
    fn additive_migration_keeps_existing_mod_and_persists_across_reopens() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("old.sqlite");
        let old = Connection::open(&path).unwrap();
        old.execute_batch(
            "CREATE TABLE mods (id INTEGER PRIMARY KEY, character TEXT NOT NULL,
                name TEXT NOT NULL, rel_path TEXT NOT NULL, enabled INTEGER NOT NULL,
                installed_at INTEGER NOT NULL, UNIQUE(character,name));
             INSERT INTO mods VALUES(8,'Firefly','Coat','mods/Firefly/Coat',1,42);",
        )
        .unwrap();
        drop(old);
        let db = Database::open(&path).unwrap();
        let before = db.get_mod(8).unwrap();
        assert!(db.list_tags().unwrap().is_empty());
        let tags = db
            .edit_tags(assign_to(&db, &[8], &[], &[], &[" 春日 ", "HD"]))
            .unwrap();
        assert_eq!(tags.len(), 2);
        assert_eq!(tags[1].name, "春日");
        drop(db);
        let db = Database::open(&path).unwrap();
        assert_eq!(db.list_tags().unwrap(), tags);
        assert_eq!(db.get_mod(8).unwrap(), before);
        assert!(db.pending_ops().unwrap().is_empty());
    }

    #[test]
    fn bulk_deltas_preserve_mixed_membership_categories_and_external_sources() {
        let db = Database::open_in_memory().unwrap();
        let a = db.upsert_mod("Firefly", "A", "mods/Firefly/A").unwrap();
        let b = db
            .insert_external_mod("Acheron", "B", "E:/offline/B")
            .unwrap();
        let cat = db.create_category("春日").unwrap();
        db.set_mod_category(a, Some(cat)).unwrap();
        db.set_mod_note(b, Some("离线")).unwrap();
        let before = db.list_mods().unwrap();
        let tags = db
            .edit_tags(assign_to(&db, &[a], &[], &[], &["A", "B"]))
            .unwrap();
        let (first, second) = (tags[0].id, tags[1].id);
        let tags = db
            .edit_tags(assign_to(&db, &[a, b], &[second, second], &[], &["春日"]))
            .unwrap();
        assert_eq!(tags[0].mod_ids, [a]);
        assert_eq!(tags[1].mod_ids, [a, b]);
        assert_eq!(tags[2].mod_ids, [a, b]);
        let tags = db
            .edit_tags(assign_to(&db, &[b, a], &[first], &[second], &[]))
            .unwrap();
        assert_eq!(tags[0].mod_ids, [a, b]);
        assert!(tags[1].mod_ids.is_empty());
        assert_eq!(tags[2].mod_ids, [a, b]);
        assert_eq!(db.list_mods().unwrap(), before);
    }

    #[test]
    fn missing_or_changed_target_rolls_back_new_tags_and_all_prior_updates() {
        let db = Database::open_in_memory().unwrap();
        let a = db.upsert_mod("Firefly", "A", "mods/Firefly/A").unwrap();
        let b = db.upsert_mod("Kafka", "B", "mods/Kafka/B").unwrap();
        let existing = db
            .edit_tags(assign_to(&db, &[a], &[], &[], &["Keep"]))
            .unwrap();
        let change = || assign_to(&db, &[a, b], &[], &[existing[0].id], &["New"]);
        let stale = change();
        db.rename_mod(b, "Updated", "mods/Kafka/Updated").unwrap();
        assert!(matches!(db.edit_tags(stale), Err(TagError(MOD_CHANGED))));
        assert_eq!(db.list_tags().unwrap(), existing);
        let stale = change();
        db.remove_mod(b).unwrap();
        assert!(db.edit_tags(stale).is_err());
        assert_eq!(db.list_tags().unwrap(), existing);
        for edit in [
            assign_to(&db, &[a], &[100], &[], &["New"]),
            assign_to(&db, &[a], &[1], &[1], &[]),
            assign_to(&db, &[], &[], &[], &["New"]),
            assign_to(&db, &[a], &[], &[], &["New", "new"]),
        ] {
            assert!(db.edit_tags(edit).is_err());
            assert_eq!(db.list_tags().unwrap(), existing);
        }
    }

    #[test]
    fn validation_rename_and_delete_only_affect_confirmed_associations() {
        let db = Database::open_in_memory().unwrap();
        let a = db.upsert_mod("Kafka", "A", "mods/Kafka/A").unwrap();
        let b = db.upsert_mod("Kafka", "B", "mods/Kafka/B").unwrap();
        let existing = db
            .edit_tags(assign_to(&db, &[a], &[], &[], &["HD", "旅行"]))
            .unwrap();
        let id = existing[0].id;
        for input in [" hd ", "旅行", " ", "a\nb", &"字".repeat(25)] {
            assert!(db
                .edit_tags(TagEdit::Create { name: input.into() })
                .is_err());
        }
        assert!(db
            .edit_tags(TagEdit::Rename {
                id,
                name: "旅行".into(),
                before: "HD".into()
            })
            .is_err());
        assert!(db
            .edit_tags(TagEdit::Rename {
                id,
                name: "旅行2".into(),
                before: "old".into()
            })
            .is_err());
        let renamed = db
            .edit_tags(TagEdit::Rename {
                id,
                name: " Hd ".into(),
                before: "HD".into(),
            })
            .unwrap();
        assert_eq!(renamed[0].name, "Hd");
        assert_eq!(renamed[0].mod_ids, [a]);
        db.edit_tags(assign_to(&db, &[a], &[], &[id], &[])).unwrap();
        db.edit_tags(assign_to(&db, &[b], &[id], &[], &[])).unwrap();
        let delete = |mod_ids| TagEdit::Delete {
            id,
            before: "Hd".into(),
            mod_ids,
        };
        assert!(db.edit_tags(delete(vec![a])).is_err());
        let kept = db.edit_tags(delete(vec![b])).unwrap();
        assert_eq!(kept, existing[1..]);
        assert_eq!(db.list_mods().unwrap().len(), 2);
    }

    #[test]
    fn large_batch_is_atomic_even_when_the_last_target_changes() {
        let db = Database::open_in_memory().unwrap();
        db.conn
            .execute_batch(
                "WITH RECURSIVE fixtures(id) AS (
                   VALUES (1) UNION ALL SELECT id + 1 FROM fixtures WHERE id < 1500
                 )
                 INSERT INTO mods (id, character, name, rel_path, installed_at)
                 SELECT id, 'Firefly', 'Mod ' || id, 'mods/Firefly/Mod ' || id, 123 FROM fixtures",
            )
            .unwrap();
        let ids = (1..=1500).collect::<Vec<_>>();
        let existing = db
            .edit_tags(assign_to(&db, &ids, &[], &[], &["摄影", "常用"]))
            .unwrap();
        assert_eq!(existing.len(), 2);
        assert!(existing.iter().all(|tag| tag.mod_ids == ids));

        let edit = assign_to(&db, &ids, &[], &[existing[0].id], &["临时"]);
        db.rename_mod(1500, "Changed", "mods/Firefly/Changed")
            .unwrap();
        assert!(matches!(db.edit_tags(edit), Err(TagError(MOD_CHANGED))));
        assert_eq!(db.list_tags().unwrap(), existing);
        assert!(db.pending_ops().unwrap().is_empty());
    }
    #[test]
    fn tag_membership_follows_moves_but_never_survives_an_uninstall() {
        let db = Database::open_in_memory().unwrap();
        let id = db.upsert_mod("Kafka", "A", "mods/Kafka/A").unwrap();
        let tags = db
            .edit_tags(assign_to(&db, &[id], &[], &[], &["常用"]))
            .unwrap();
        db.reassign_character(id, "Firefly", "mods/Firefly/A")
            .unwrap();
        db.rename_mod(id, "B", "mods/Firefly/B").unwrap();
        assert_eq!(db.upsert_mod("Firefly", "B", "mods/Firefly/B").unwrap(), id);
        assert_eq!(db.list_tags().unwrap(), tags);
        db.remove_mod(id).unwrap();
        assert_eq!(db.upsert_mod("Kafka", "New", "mods/Kafka/New").unwrap(), id);
        assert!(db.list_tags().unwrap()[0].mod_ids.is_empty());
    }
}
