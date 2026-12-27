use std::path::PathBuf;

#[derive(Debug, Clone)]
pub struct LibraryLayout {
    pub root: PathBuf,
}

impl LibraryLayout {
    pub fn new(root: impl Into<PathBuf>) -> Self {
        Self { root: root.into() }
    }
    pub fn mods_root(&self) -> PathBuf {
        self.root.join("mods")
    }
    pub fn db_path(&self) -> PathBuf {
        self.root.join("liquimod.db")
    }
    pub fn runtime_root(&self) -> PathBuf {
        self.root.join(".liquimod-runtime")
    }
    pub fn runtime_mod_dir(&self, id: i64) -> PathBuf {
        self.runtime_root().join(id.to_string())
    }
    pub fn character_dir(&self, character: &str) -> PathBuf {
        self.mods_root().join(character)
    }
    pub fn mod_dir(&self, character: &str, name: &str) -> PathBuf {
        self.character_dir(character).join(name)
    }
}

pub fn is_valid_segment(s: &str) -> bool {
    if s.is_empty()
        || s == "."
        || s == ".."
        || s.ends_with([' ', '.'])
        || s.chars().any(|c| {
            c <= '\u{1f}' || matches!(c, '/' | '\\' | ':' | '<' | '>' | '"' | '|' | '?' | '*')
        })
    {
        return false;
    }

    // Windows 保留设备名（不含扩展名且大小写不敏感）。
    let stem = s
        .split('.')
        .next()
        .unwrap_or(s)
        .trim_end()
        .to_ascii_uppercase();
    if matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL") {
        return false;
    }
    if let Some(rest) = stem
        .strip_prefix("COM")
        .or_else(|| stem.strip_prefix("LPT"))
    {
        if rest.len() == 1 && matches!(rest.as_bytes()[0], b'1'..=b'9') {
            return false;
        }
    }

    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn layout_paths() {
        let l = LibraryLayout::new("C:/lib");
        assert_eq!(l.mods_root(), PathBuf::from("C:/lib").join("mods"));
        assert_eq!(l.db_path(), PathBuf::from("C:/lib").join("liquimod.db"));
        assert_eq!(
            l.character_dir("Firefly"),
            PathBuf::from("C:/lib").join("mods").join("Firefly")
        );
        assert_eq!(
            l.mod_dir("Firefly", "Summer"),
            PathBuf::from("C:/lib")
                .join("mods")
                .join("Firefly")
                .join("Summer")
        );
    }

    #[test]
    fn rejects_bad_segments() {
        assert!(!is_valid_segment(""));
        assert!(!is_valid_segment("a/b"));
        assert!(!is_valid_segment("a\\b"));
        assert!(!is_valid_segment(".."));
        assert!(!is_valid_segment("."));
        assert!(!is_valid_segment("Firefly "));
        assert!(!is_valid_segment("mod."));
        assert!(is_valid_segment("流萤 Firefly"));
        assert!(!is_valid_segment("D:foo"));
        assert!(!is_valid_segment("foo:bar"));
        assert!(!is_valid_segment("CON"));
        assert!(!is_valid_segment("nul.txt"));
        assert!(!is_valid_segment("COM1"));
        assert!(!is_valid_segment("lpt9.log"));
        assert!(!is_valid_segment("a*b"));
        assert!(!is_valid_segment("a?b"));
        assert!(!is_valid_segment("a\u{0007}b"));
        assert!(is_valid_segment("Comment"));
    }
}
