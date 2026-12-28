//! 文件系统变动之前提交意图，完成后在同一事务内切换索引、回收站和操作日志。
use super::{now_unix, Database};
use crate::error::{LiquiModError::LibraryChange as Invalid, Result};
use crate::models::ModEntry;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

pub(crate) const OP: &str = "recycle";
const STALE: &str = "回收站记录已变更，请刷新后重试";

pub(super) fn init(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS recycle_bin (
            token TEXT PRIMARY KEY NOT NULL,
            mod_id INTEGER NOT NULL UNIQUE,
            payload TEXT NOT NULL,
            manifest TEXT NOT NULL,
            category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
            deleted_at INTEGER NOT NULL,
            phase TEXT NOT NULL CHECK (phase IN ('put','stored','restore','purge')),
            op_id INTEGER
         );",
    )?;
    Ok(())
}

#[derive(Debug, Serialize, Deserialize)]
pub(crate) struct Snapshot {
    pub entry: ModEntry,
    tags: Vec<i64>,
    groups: Vec<i64>,
    #[serde(default)]
    aliases: Vec<super::keys::KeyAlias>,
}

pub(crate) struct Record {
    pub token: String,
    pub snapshot: Snapshot,
    pub phase: String,
    pub deleted_at: i64,
    op_id: Option<i64>,
}

impl Database {
    pub(crate) fn bin_record(&self, token: &str) -> Result<Record> {
        let (id, payload, category_id, deleted_at, phase, op_id) = self.conn.query_row(
            "SELECT mod_id,payload,category_id,deleted_at,phase,op_id FROM recycle_bin WHERE token=?1",
            [token],|r| Ok((r.get::<_,i64>(0)?,r.get::<_,String>(1)?,r.get(2)?,r.get(3)?,r.get(4)?,r.get(5)?)),
        ).optional()?.ok_or(Invalid(STALE))?;
        let mut snapshot: Snapshot =
            serde_json::from_str(&payload).map_err(|_| Invalid("无法读取回收站元数据"))?;
        if snapshot.entry.id != id {
            return Err(Invalid(STALE));
        }
        // 分类编号可能复用。外键在删除分类时已置空，不能用原快照中的编号。
        snapshot.entry.category_id = category_id;
        Ok(Record {
            token: token.into(),
            snapshot,
            phase,
            deleted_at,
            op_id,
        })
    }

    pub(crate) fn bin_records(&self, pending: bool) -> Result<Vec<Record>> {
        let mut query=self.conn.prepare(
            "SELECT token FROM recycle_bin WHERE NOT ?1 OR phase <> 'stored' ORDER BY deleted_at DESC,rowid DESC",
        )?;
        let tokens = query
            .query_map([pending], |r| r.get::<_, String>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        tokens.iter().map(|t| self.bin_record(t)).collect()
    }

    pub(crate) fn bin_manifest(&self, token: &str) -> Result<String> {
        Ok(self.conn.query_row(
            "SELECT manifest FROM recycle_bin WHERE token=?1",
            [token],
            |r| r.get(0),
        )?)
    }

    pub(crate) fn begin_put(&self, entry: ModEntry, token: &str, manifest: &str) -> Result<()> {
        let tx = self.conn.unchecked_transaction()?;
        if entry.enabled || self.get_mod(entry.id)? != entry {
            return Err(Invalid("Mod 状态已改变，请重新选择"));
        }
        let links = |sql: &str| -> Result<Vec<i64>> {
            let mut stmt = tx.prepare(sql)?;
            let ids = stmt
                .query_map([entry.id], |r| r.get(0))?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            Ok(ids)
        };
        let snapshot = Snapshot {
            aliases: self.key_aliases(entry.id)?,
            tags: links("SELECT tag_id FROM mod_tags WHERE mod_id=?1")?,
            groups: links("SELECT group_id FROM group_members WHERE mod_id=?1")?,
            entry,
        };
        let payload =
            serde_json::to_string(&snapshot).map_err(|_| Invalid("无法保存回收站元数据"))?;
        let op = self.op_begin(OP, token)?;
        tx.execute(
            "INSERT INTO recycle_bin(token,mod_id,payload,manifest,category_id,deleted_at,phase,op_id)
             VALUES(?1,?2,?3,?4,?5,?6,'put',?7)",
            params![token,snapshot.entry.id,payload,manifest,snapshot.entry.category_id,now_unix(),op],
        )?;
        tx.commit()?;
        Ok(())
    }

    pub(crate) fn begin_bin_action(&self, token: &str, phase: &str) -> Result<()> {
        let tx = self.conn.unchecked_transaction()?;
        let op = self.op_begin(OP, token)?;
        if tx.execute(
            "UPDATE recycle_bin SET phase=?2,op_id=?3 WHERE token=?1 AND phase='stored'",
            params![token, phase, op],
        )? != 1
        {
            return Err(Invalid(STALE));
        }
        tx.commit()?;
        Ok(())
    }

    /// committed 表示目录已经成功改名或清空。取消时保留原来的索引状态。
    pub(crate) fn finish_bin(&self, token: &str, committed: bool) -> Result<()> {
        let tx = self.conn.unchecked_transaction()?;
        let record = self.bin_record(token)?;
        let op = record.op_id.ok_or(Invalid(STALE))?;
        let m = &record.snapshot.entry;
        let keep = match (record.phase.as_str(), committed) {
            ("put", true) => {
                if self.get_mod(m.id)? != *m {
                    return Err(Invalid("Mod 信息已改变，已保留回收目录"));
                }
                self.remove_mod(m.id)?;
                true
            }
            ("restore", true) => {
                tx.execute(
                    "INSERT INTO mods (id,character,name,rel_path,enabled,installed_at,size_bytes,file_count,
                     category_id,note,cover_image,is_favorite,sort_order,active_variant)
                     VALUES (?1,?2,?3,?4,0,?5,?6,?7,?8,?9,?10,?11,?12,?13)",
                    params![m.id,m.character,m.name,m.rel_path,m.installed_at,m.size_bytes,m.file_count,
                        m.category_id,m.note,m.cover_image,m.is_favorite,m.sort_order,m.active_variant],
                )?;
                // 只恢复仍存在的关系，不能复活用户稍后删除的标签、合集或外观。
                for a in record.snapshot.aliases {
                    self.store_key_alias(m.id, &a)?;
                }
                for id in record.snapshot.tags {
                    tx.execute(
                        "INSERT INTO mod_tags(mod_id,tag_id) SELECT ?1,id FROM tags WHERE id=?2",
                        [m.id, id],
                    )?;
                }
                for id in record.snapshot.groups {
                    tx.execute(
                        "INSERT INTO group_members(mod_id,group_id) SELECT ?1,id FROM mod_groups
                       WHERE id=?2 AND (character='' OR character=?3)",
                        params![m.id, id, m.character],
                    )?;
                }
                false
            }
            ("purge", true) | ("put", false) => false,
            ("purge" | "restore", false) => true,
            _ => return Err(Invalid(STALE)),
        };
        if keep {
            tx.execute(
                "UPDATE recycle_bin SET phase='stored',op_id=NULL WHERE token=?1",
                [token],
            )?;
        } else {
            tx.execute("DELETE FROM recycle_bin WHERE token=?1", [token])?;
        }
        self.op_finish(op)?;
        tx.commit()?;
        Ok(())
    }
}
