//! 只读诊断的输入。禁止进入 Junction、符号链接、隐藏目录和停用文件。
//! 对条目数、单文件和总量分别设限，库级扫描只报告实际读到的结果。
use crate::safe_path::is_link;
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
};

const FILE_LIMIT: u64 = 8 * 1024 * 1024;
const TOTAL_LIMIT: u64 = 32 * 1024 * 1024;

pub(super) struct Inputs {
    remaining: u64,
    visited: usize,
    files: Vec<PathBuf>,
    pub partial: bool,
}

impl Inputs {
    pub fn new(root: &Path, depth: usize) -> Self {
        let mut s = Self {
            remaining: TOTAL_LIMIT,
            visited: 0,
            files: vec![],
            partial: false,
        };
        if fs::symlink_metadata(root).is_ok_and(|m| m.is_dir() && !is_link(&m)) {
            s.visit(root, depth);
            s.files.sort_unstable_by(|a, b| b.cmp(a));
        } else {
            s.partial = true;
        }
        s
    }

    fn visit(&mut self, dir: &Path, depth: usize) {
        let Ok(entries) = fs::read_dir(dir) else {
            self.partial = true;
            return;
        };
        for row in entries {
            if self.visited >= 50_000 || self.files.len() >= 1024 {
                self.partial = true;
                return;
            }
            self.visited += 1;
            let Ok(entry) = row else {
                self.partial = true;
                continue;
            };
            let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
            if name.starts_with('.') || name.starts_with("disabled") {
                continue;
            }
            let path = entry.path();
            let Ok(meta) = fs::symlink_metadata(&path) else {
                self.partial = true;
                continue;
            };
            if is_link(&meta) {
                self.partial = true;
            } else if meta.is_dir() {
                if depth > 0 {
                    self.visit(&path, depth - 1);
                } else {
                    self.partial = true;
                }
            } else if meta.is_file() && name.ends_with(".ini") {
                self.files.push(path);
            }
        }
    }
}

impl Iterator for Inputs {
    type Item = String;
    fn next(&mut self) -> Option<String> {
        while let Some(file) = self.files.pop() {
            let limit = self.remaining.min(FILE_LIMIT);
            if !fs::symlink_metadata(&file)
                .is_ok_and(|m| m.is_file() && !is_link(&m) && m.len() <= limit)
            {
                self.partial = true;
                continue;
            }
            let mut bytes = Vec::new();
            let read = fs::File::open(file).and_then(|f| f.take(limit + 1).read_to_end(&mut bytes));
            self.remaining = self.remaining.saturating_sub(bytes.len() as u64);
            if read.is_ok() && bytes.len() as u64 <= limit {
                if let Ok(s) = String::from_utf8(bytes) {
                    return Some(s);
                }
            }
            self.partial = true;
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn oversized_and_invalid_files_report_partial_results() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        fs::write(root.join("disabled.ini"), "ignored").unwrap();
        fs::write(root.join("ok.INI"), "one").unwrap();
        fs::write(root.join("invalid.ini"), [0xff]).unwrap();
        fs::File::create(root.join("large.ini"))
            .unwrap()
            .set_len(FILE_LIMIT + 1)
            .unwrap();
        let mut files = Inputs::new(root, 3);
        assert_eq!(files.by_ref().collect::<Vec<_>>(), ["one"]);
        assert!(files.partial);
    }
    #[test]
    #[cfg(windows)]
    fn junction_does_not_leak_keys_or_hashes() {
        let tmp = tempfile::tempdir().unwrap();
        let other = tempfile::tempdir().unwrap();
        fs::write(other.path().join("private.ini"), "secret").unwrap();
        junction::create(other.path(), tmp.path().join("link")).unwrap();
        let mut entries = Inputs::new(tmp.path(), 3);
        assert!(entries.next().is_none());
        assert!(entries.partial);
        assert!(Inputs::new(&tmp.path().join("link"), 3).next().is_none());
    }
}
