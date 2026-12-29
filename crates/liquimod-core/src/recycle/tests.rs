use super::*;
use crate::db::groups::{GroupEdit, ModRef};
use crate::db::tags::{TagEdit, TagTarget};

fn fixture() -> (tempfile::TempDir, Library, ModEntry, PathBuf) {
    let tmp = tempfile::tempdir().unwrap();
    let lib = Library::init(tmp.path()).unwrap();
    let source = lib.layout.mod_dir("A", "F");
    fs::create_dir_all(source.join("B/Empty")).unwrap();
    fs::write(source.join("B/a.ini"), b"inside").unwrap();
    fs::write(source.join("config.ini"), b"original").unwrap();
    let entry = lib.scan().unwrap().pop().unwrap();
    (tmp, lib, entry, source)
}

#[test]
fn restores_the_same_identity_and_metadata_after_reopen_and_rescan() {
    let (tmp, lib, m, source) = fixture();
    let category = lib.db.create_category("手动").unwrap();
    lib.db.set_mod_category(m.id, Some(category)).unwrap();
    lib.db.set_mod_note(m.id, Some("说明")).unwrap();
    lib.db.set_mod_cover_image(m.id, Some("B/p.jpg")).unwrap();
    lib.db.set_mod_favorite(m.id, true).unwrap();
    lib.db.set_active_variant(m.id, Some("B")).unwrap();
    lib.db
        .edit_tags(TagEdit::Assign {
            mods: vec![TagTarget {
                id: m.id,
                name: m.name.clone(),
                installed_at: m.installed_at,
            }],
            add: vec![],
            remove: vec![],
            create: vec!["测试".into()],
        })
        .unwrap();
    let groups = lib
        .db
        .edit_group(GroupEdit::Save {
            original: None,
            name: "系列".into(),
            character: "".into(),
            members: vec![ModRef::from(&m)],
        })
        .unwrap();
    let expected = lib.db.get_mod(m.id).unwrap();
    let preset = lib.db.save_preset("S", &[m.id]).unwrap();
    lib.recycle_mod(m.id).unwrap();
    assert_eq!(lib.db.preview_preset(preset, "S").unwrap().missing, 1);
    assert!(!source.exists());
    assert!(lib.scan().unwrap().is_empty());
    drop(lib);
    let lib = Library::open(tmp.path()).unwrap();
    let bin = lib.list_bin().unwrap();
    assert_eq!(bin.len(), 1);
    assert!(bin[0].problem.is_none());
    lib.restore_mod(&bin[0].token).unwrap();
    assert_eq!(lib.db.get_mod(m.id).unwrap(), expected);
    assert_eq!(lib.db.preview_preset(preset, "S").unwrap().missing, 0);
    assert_eq!(lib.db.list_tags().unwrap()[0].mod_ids, vec![m.id]);
    assert_eq!(lib.db.list_groups().unwrap(), groups);
    assert_eq!(fs::read(source.join("B/a.ini")).unwrap(), b"inside");
    assert!(lib.list_bin().unwrap().is_empty());
    assert!(lib.db.pending_ops().unwrap().is_empty());
    assert!(lib.restore_mod(&bin[0].token).is_err());
}

#[test]
fn name_collisions_and_reused_categories_cannot_overwrite_or_reassign() {
    let (_tmp, lib, m, source) = fixture();
    let c = lib.db.create_category("删除我").unwrap();
    lib.db.set_mod_category(m.id, Some(c)).unwrap();
    lib.recycle_mod(m.id).unwrap();
    lib.db.delete_category(c).unwrap();
    lib.db.create_category("新建分类").unwrap();
    let next = lib
        .db
        .insert_external_mod("B", "Other", "/offline")
        .unwrap();
    assert_ne!(next, m.id);
    let token = lib.list_bin().unwrap().pop().unwrap().token;
    fs::create_dir(&source).unwrap();
    fs::write(source.join("user"), b"important").unwrap();
    assert!(lib.restore_mod(&token).is_err());
    assert!(lib.list_bin().unwrap()[0].problem.is_some());
    assert_eq!(fs::read(source.join("user")).unwrap(), b"important");
    fs::rename(&source, source.with_file_name("other")).unwrap();
    lib.restore_mod(&token).unwrap();
    assert_eq!(lib.db.get_mod(m.id).unwrap().category_id, None);
}

#[test]
fn changed_files_and_unconfirmed_or_foreign_deletions_are_rejected() {
    let (_tmp, lib, m, source) = fixture();
    lib.recycle_mod(m.id).unwrap();
    let token = lib.list_bin().unwrap().pop().unwrap().token;
    assert!(lib.purge_mod(&token, "other").is_err());
    let bin = archived(&lib.layout, &token).unwrap();
    fs::write(bin.join("config.ini"), b"replaced").unwrap();
    assert!(lib.purge_mod(&token, "F").is_err());
    assert!(lib.restore_mod(&token).is_err());
    assert!(!source.exists());
    fs::write(bin.join("config.ini"), b"original").unwrap();
    fs::write(bin.join("extra"), b"new").unwrap();
    assert!(lib.purge_mod(&token, "F").is_err());
    fs::remove_file(bin.join("extra")).unwrap();
    lib.purge_mod(&token, "F").unwrap();
    assert!(!bin.exists());
    assert!(lib.list_bin().unwrap().is_empty());
}

#[test]
fn pending_rename_before_and_after_filesystem_change_recovers_metadata() {
    for after in [true, false] {
        let (tmp, lib, m, source) = fixture();
        let token = uuid::Uuid::new_v4().to_string();
        fs::create_dir(tmp.path().join(BIN)).unwrap();
        let bin = archived(&lib.layout, &token).unwrap();
        lib.db
            .begin_put(
                m.clone(),
                &token,
                &serde_json::to_string(&manifest(&source).unwrap()).unwrap(),
            )
            .unwrap();
        if after {
            fs::rename(&source, &bin).unwrap();
        }
        drop(lib);
        let lib = Library::open(tmp.path()).unwrap();
        assert_eq!(lib.list_bin().unwrap().len(), usize::from(after));
        assert!(lib.db.pending_ops().unwrap().is_empty());
        if !after {
            lib.recycle_mod(m.id).unwrap();
        }
        let token = lib.list_bin().unwrap().pop().unwrap().token;
        lib.db.begin_bin_action(&token, "restore").unwrap();
        if after {
            fs::rename(&bin, &source).unwrap();
        }
        drop(lib);
        let lib = Library::open(tmp.path()).unwrap();
        if !after {
            lib.restore_mod(&token).unwrap();
        }
        assert_eq!(lib.list().unwrap(), vec![m]);
        assert!(lib.db.pending_ops().unwrap().is_empty());
    }
}

#[test]
fn interrupted_purge_needs_new_consent_and_only_removes_known_remaining_files() {
    let (tmp, lib, m, _) = fixture();
    lib.recycle_mod(m.id).unwrap();
    let token = lib.list_bin().unwrap().pop().unwrap().token;
    let bin = archived(&lib.layout, &token).unwrap();
    lib.db.begin_bin_action(&token, "purge").unwrap();
    fs::remove_file(bin.join("config.ini")).unwrap();
    drop(lib);
    let lib = Library::open(tmp.path()).unwrap();
    assert!(bin.join("B/a.ini").is_file());
    assert!(lib.restore_mod(&token).is_err());
    lib.purge_mod(&token, "F").unwrap();
    assert!(!bin.exists());
}

#[test]
fn refuses_enabled_external_and_forged_paths() {
    let (_tmp, lib, m, source) = fixture();
    lib.db.set_enabled(m.id, true).unwrap();
    assert!(lib.recycle_mod(m.id).is_err());
    let id = lib
        .db
        .insert_external_mod("K", "external", source.to_str().unwrap())
        .unwrap();
    assert!(lib.recycle_mod(id).is_err());
    let id = lib.db.upsert_mod("K", "fake", "mods/A/F").unwrap();
    assert!(lib.recycle_mod(id).is_err());
    assert_eq!(fs::read(source.join("config.ini")).unwrap(), b"original");
    assert!(lib.list_bin().unwrap().is_empty());
}

#[cfg(windows)]
#[test]
fn rejects_junctions_inside_source_and_in_place_of_bin() {
    let (tmp, lib, m, source) = fixture();
    let other = tempfile::tempdir().unwrap();
    fs::write(other.path().join("user"), b"safe").unwrap();
    let link = source.join("link");
    junction::create(other.path(), &link).unwrap();
    assert!(lib.recycle_mod(m.id).is_err());
    junction::delete(&link).unwrap();
    let root = tmp.path().join(BIN);
    if root.is_dir() {
        fs::remove_dir(&root).unwrap();
    }
    junction::create(other.path(), &root).unwrap();
    assert!(lib.recycle_mod(m.id).is_err());
    assert_eq!(fs::read(other.path().join("user")).unwrap(), b"safe");
    junction::delete(&root).unwrap();
}

#[test]
fn migrating_storage_preserves_the_recovery_manifest() {
    let (_tmp, lib, m, _) = fixture();
    let dest = tempfile::tempdir().unwrap();
    lib.recycle_mod(m.id).unwrap();
    let report = crate::storage::migrate_library(&lib, dest.path()).unwrap();
    let migrated = Library::open(&report.library_root).unwrap();
    let token = migrated.list_bin().unwrap().pop().unwrap().token;
    migrated.restore_mod(&token).unwrap();
    assert_eq!(migrated.db.get_mod(m.id).unwrap(), m);
    assert_eq!(lib.list_bin().unwrap().len(), 1);
}
