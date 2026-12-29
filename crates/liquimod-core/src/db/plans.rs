//! 预设编辑使用原始成员快照做并发检查，只有导出时才转换为与本地编号无关的清单。
use super::{groups::ModRef, now_unix, Database};
use crate::error::{LiquiModError::LibraryChange as Invalid, Result};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

#[derive(Debug, PartialEq, Eq, Clone, Serialize, Deserialize)]
pub struct Plan {
    pub id: i64,
    pub name: String,
    pub note: String,
    pub mod_ids: Vec<i64>,
}

#[derive(Debug, Deserialize)]
pub struct PlanEdit {
    pub original: Option<Plan>,
    pub name: String,
    pub note: String,
    pub members: Vec<ModRef>,
    pub keep_missing: Vec<i64>,
}

const STALE: &str = "预设或关联的 Mod 已变化，请重新打开预设";

impl Database {
    pub fn list_plans(&self) -> Result<Vec<Plan>> {
        let mut stmt=self.conn.prepare_cached(
            "SELECT p.id,p.name,IFNULL(n.note,''),m.mod_id FROM presets p
             LEFT JOIN preset_notes n ON p.id=n.preset_id LEFT JOIN preset_entries m ON p.id=m.preset_id
             ORDER BY p.created_at DESC,p.id DESC,m.mod_id",
        )?;
        let mut rows = stmt.query([])?;
        let mut plans: Vec<Plan> = vec![];
        while let Some(row) = rows.next()? {
            let id = row.get(0)?;
            if plans.last().is_none_or(|p| p.id != id) {
                plans.push(Plan {
                    id,
                    name: row.get(1)?,
                    note: row.get(2)?,
                    mod_ids: vec![],
                });
            }
            if let (Some(plan), Some(mod_id)) = (plans.last_mut(), row.get::<_, Option<i64>>(3)?) {
                plan.mod_ids.push(mod_id);
            }
        }
        Ok(plans)
    }

    pub fn save_plan(&self, edit: PlanEdit) -> Result<i64> {
        let name = edit.name.trim();
        let note = edit.note.trim();
        if name.is_empty() || name.chars().count() > 80 || name.chars().any(char::is_control) {
            return Err(Invalid("预设名称需为 1–80 个字符，不能有控制字符"));
        }
        if note.chars().count() > 500 || note.contains('\0') {
            return Err(Invalid("备注不能超过 500 个字符"));
        }
        let tx = self.conn.unchecked_transaction()?;
        let current = self.list_plans()?;
        let editing = edit.original.as_ref().map(|p| p.id);
        if edit.original.as_ref().is_some_and(|p| !current.contains(p)) {
            return Err(Invalid(STALE));
        }
        if current
            .iter()
            .any(|p| Some(p.id) != editing && p.name.to_lowercase() == name.to_lowercase())
        {
            return Err(Invalid("已存在同名预设，请使用其他名称"));
        }
        let mut ids = BTreeSet::new();
        for member in &edit.members {
            member.check(self)?;
            if !ids.insert(member.id) {
                return Err(Invalid("同一 Mod 不能重复添加"));
            }
        }
        for id in edit.keep_missing {
            if edit
                .original
                .as_ref()
                .is_none_or(|p| p.mod_ids.binary_search(&id).is_err())
                || tx.query_row("SELECT EXISTS(SELECT 1 FROM mods WHERE id=?1)", [id], |r| {
                    r.get::<_, bool>(0)
                })?
            {
                return Err(Invalid(STALE));
            }
            ids.insert(id);
        }
        let id = if let Some(id) = editing {
            tx.execute(
                "UPDATE presets SET name=?2,created_at=?3 WHERE id=?1",
                params![id, name, now_unix()],
            )?;
            tx.execute("DELETE FROM preset_entries WHERE preset_id=?1", [id])?;
            id
        } else {
            tx.execute(
                "INSERT INTO presets(name,created_at) VALUES(?1,?2)",
                params![name, now_unix()],
            )?;
            tx.last_insert_rowid()
        };
        tx.execute("INSERT INTO preset_notes(preset_id,note) VALUES(?1,?2) ON CONFLICT(preset_id) DO UPDATE SET note=excluded.note",params![id,note])?;
        {
            let mut insert =
                tx.prepare_cached("INSERT INTO preset_entries(preset_id,mod_id) VALUES(?1,?2)")?;
            for mid in ids {
                insert.execute([id, mid])?;
            }
        }
        tx.commit()?;
        Ok(id)
    }

    pub fn export_plan(&self, game: &str, plan: &Plan) -> Result<Vec<u8>> {
        let tx = self.conn.unchecked_transaction()?;
        if !self.list_plans()?.contains(plan) {
            return Err(Invalid(STALE));
        }
        let mut mods = Vec::new();
        for id in &plan.mod_ids {
            let m = self
                .get_mod(*id)
                .map_err(|_| Invalid("预设中有缺失的 Mod，请先恢复或编辑清单"))?;
            mods.push(serde_json::json!({"character":m.character,"name":m.name}));
        }
        if mods.len() > 10_000 {
            return Err(Invalid("单个导出文件最多包含 10,000 个 Mod"));
        }
        let document = serde_json::json!({"format":"liquimod.preset","version":1,"game":game,"name":plan.name,"note":plan.note,"mods":mods});
        let bytes =
            serde_json::to_vec_pretty(&document).map_err(|_| Invalid("无法生成预设文件"))?;
        if bytes.len() > 4 * 1024 * 1024 {
            return Err(Invalid("预设文件超过 4 MB，请拆分后重试"));
        }
        tx.commit()?;
        Ok(bytes)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn portable_manifest_excludes_source_paths_ids_and_other_private_metadata() {
        let db = Database::open_in_memory().unwrap();
        let id = db.insert_external_mod("A", "Dress", "D:/private").unwrap();
        db.set_mod_note(id, Some("private")).unwrap();
        db.save_plan(PlanEdit {
            original: None,
            name: "常用".into(),
            note: "切换前".into(),
            members: vec![ModRef::from(&db.get_mod(id).unwrap())],
            keep_missing: vec![],
        })
        .unwrap();
        let plan = db.list_plans().unwrap().pop().unwrap();
        let doc: serde_json::Value =
            serde_json::from_slice(&db.export_plan("hsr", &plan).unwrap()).unwrap();
        assert_eq!(
            doc,
            serde_json::json!({"format":"liquimod.preset","version":1,"game":"hsr","name":"常用","note":"切换前","mods":[{"character":"A","name":"Dress"}]})
        );
        assert!(!db.get_mod(id).unwrap().enabled);
        db.save_preset("常用", &[]).unwrap();
        assert!(db.export_plan("hsr", &plan).is_err());
        assert_eq!(db.list_plans().unwrap()[0].note, "切换前");
    }

    #[test]
    fn editing_preserves_only_confirmed_missing_entries_and_rejects_stale_overwrites() {
        let db = Database::open_in_memory().unwrap();
        let id = db.save_preset("one", &[500]).unwrap();
        let original = db.list_plans().unwrap().pop().unwrap();
        let edit = |missing| PlanEdit {
            original: Some(original.clone()),
            name: "renamed".into(),
            note: "hello".into(),
            members: vec![],
            keep_missing: vec![missing],
        };
        assert!(db.export_plan("hsr", &original).is_err());
        assert!(db.save_plan(edit(501)).is_err());
        assert_eq!(db.save_plan(edit(500)).unwrap(), id);
        assert_eq!(db.preset_mod_ids(id).unwrap(), vec![500]);
        assert!(db.save_plan(edit(500)).is_err());
        db.delete_preset(id).unwrap();
        db.save_preset("other", &[]).unwrap();
        assert_eq!(db.list_plans().unwrap()[0].note, "");
    }
}
