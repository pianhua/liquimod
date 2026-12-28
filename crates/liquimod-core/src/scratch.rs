//! 导入暂存区。所有权和使用锁都放在内容目录外，避免混入 Mod 或被归档内容伪造。
use crate::error::{LiquiModError::LibraryChange as Invalid, Result};
use crate::managed_path::{checked, exists, ordinary_tree, UNSAFE};
use crate::safe_path::is_link;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use uuid::Uuid;

const PREFIX: &str = "liquimod-work-";
const OWNER: &str = ".liquimod-owner";
const CONTENT: &str = "data";

pub(crate) enum Scratch {
    Preview(tempfile::TempDir),
    Managed {
        root: PathBuf,
        data: PathBuf,
        lease: File,
    },
}

impl Scratch {
    pub(crate) fn new(library: Option<&Path>) -> Result<Self> {
        let Some(root) = library else {
            return Ok(Self::Preview(
                tempfile::Builder::new().prefix("liquimod-").tempdir()?,
            ));
        };
        let tmp = checked(root, Path::new("tmp"))?;
        fs::create_dir_all(&tmp)?;
        let name = format!("{PREFIX}{}", Uuid::new_v4());
        let work = tmp.join(&name);
        fs::create_dir(&work)?;
        let mut lease = File::create_new(work.join(OWNER))?;
        lease.try_lock().map_err(std::io::Error::from)?;
        lease.write_all(name.as_bytes())?;
        let data = work.join(CONTENT);
        let scratch = Self::Managed {
            root: root.to_owned(),
            data,
            lease,
        };
        fs::create_dir(scratch.path())?;
        Ok(scratch)
    }

    pub(crate) fn path(&self) -> &Path {
        match self {
            Self::Preview(temp) => temp.path(),
            Self::Managed { data, .. } => data,
        }
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        if let Self::Managed { root, data, lease } = self {
            if let Some(work) = data.parent() {
                if let Err(error) = clean_owned(root, work, lease) {
                    tracing::warn!(%error, "保留无法核验或清理的导入暂存目录");
                }
            }
        }
    }
}

// 只有持有本目录的排他锁才能清理。意外条目或缺少标记都交由用户检查。
fn clean_owned(root: &Path, work: &Path, lease: &File) -> Result<()> {
    let rel = work.strip_prefix(root).map_err(|_| Invalid(UNSAFE))?;
    let dir = checked(root, rel)?;
    let owner = dir.join(OWNER);
    let info = fs::symlink_metadata(&owner)?;
    if is_link(&info)
        || !info.is_file()
        || same_file::Handle::from_file(lease.try_clone()?)?
            != same_file::Handle::from_path(&owner)?
    {
        return Err(Invalid(UNSAFE));
    }
    for entry in fs::read_dir(&dir)? {
        let name = entry?.file_name();
        if name != OWNER && name != CONTENT {
            return Err(Invalid(UNSAFE));
        }
    }
    let data = dir.join(CONTENT);
    if exists(&data)? {
        ordinary_tree(&data)?;
        fs::remove_dir_all(data)?;
    }
    fs::remove_file(owner)?;
    fs::remove_dir(dir)?;
    Ok(())
}

/// 只回收上次崩溃遗留的暂存区。旧版无标记目录、备份和正在解压的目录全部保留。
pub(crate) fn recover(root: &Path) -> Result<()> {
    let tmp = checked(root, Path::new("tmp"))?;
    if !exists(&tmp)? {
        return Ok(());
    }
    for entry in fs::read_dir(tmp)? {
        let entry = entry?;
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        let Some(token) = name.strip_prefix(PREFIX) else {
            continue;
        };
        if token.len() != 36 || Uuid::parse_str(token).is_err() || !exists(&entry.path())? {
            continue;
        }
        let owner = entry.path().join(OWNER);
        let info = match fs::symlink_metadata(&owner) {
            Ok(info) if info.is_file() && !is_link(&info) => info,
            _ => continue,
        };
        if info.len() != name.len() as u64 {
            continue;
        }
        let mut lease = File::options().read(true).write(true).open(owner)?;
        match lease.try_lock() {
            Err(std::fs::TryLockError::WouldBlock) => continue,
            Err(std::fs::TryLockError::Error(e)) => return Err(e.into()),
            Ok(()) => {}
        }
        let mut marker = vec![0; name.len()];
        lease.read_exact(&mut marker)?;
        if marker == name.as_bytes() {
            clean_owned(root, &entry.path(), &lease)?;
        }
    }
    Ok(())
}
