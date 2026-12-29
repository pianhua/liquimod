//! 导入预览需要同时保留命中的目标和依据，不能把最高分当作用户的决定。
use super::{CharacterInfo, Game, WeaponInfo};
use aho_corasick::{AhoCorasick, MatchKind};
use serde::Serialize;
use std::collections::{BTreeMap, HashMap};
use std::path::Path;
use std::sync::{Arc, Mutex};

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Evidence {
    Name,
    Path,
    Ini,
    Text,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct ImportCandidate {
    pub target: String,
    pub source: Evidence,
    pub keyword: String,
}

struct Term {
    keyword: String,
    targets: Vec<String>,
}

/// 每个目标对同一别名只计一次。共享别名保留所有可能的归属。
struct Catalog {
    characters: Arc<[CharacterInfo]>,
    weapons: Arc<[WeaponInfo]>,
    search: AhoCorasick,
    terms: Vec<Term>,
}

pub(crate) struct Matcher {
    catalog: Arc<Catalog>,
    hits: HashMap<String, (Evidence, usize, usize)>,
}

fn normalize(text: &str) -> String {
    // 保留字节位置，以便短名称也能按原始资源名的大小写检查边界。
    text.to_ascii_lowercase().replace(['_', '-'], " ")
}

impl Catalog {
    fn for_game(game: &dyn Game) -> std::io::Result<Arc<Self>> {
        // 同批文件共用一份只读词典。图鉴重新加载时替换 Arc，下一项自动使用新数据。
        static LAST: Mutex<Option<Arc<Catalog>>> = Mutex::new(None);
        let characters = game.characters();
        let weapons = game.weapons();
        let mut last = LAST.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(cache) = last.as_ref() {
            if Arc::ptr_eq(&cache.characters, &characters)
                && (Arc::ptr_eq(&cache.weapons, &weapons)
                    || (cache.weapons.is_empty() && weapons.is_empty()))
            {
                return Ok(Arc::clone(cache));
            }
        }
        let mut names = BTreeMap::<String, Term>::new();
        let mut add = |target: &str, display: &str, image: &str, keys: &[String]| {
            if target.eq_ignore_ascii_case("others") || !crate::paths::is_valid_segment(target) {
                return;
            }
            let stem = Path::new(image)
                .file_stem()
                .and_then(|p| p.to_str())
                .unwrap_or_default();
            for raw in [target, display, stem]
                .into_iter()
                .chain(keys.iter().map(String::as_str))
            {
                let word = raw.trim();
                if word.is_empty() || word.len() < 2 || !word.chars().any(char::is_alphabetic) {
                    continue;
                }
                let term = names.entry(normalize(word)).or_insert_with(|| Term {
                    keyword: word.to_owned(),
                    targets: Vec::new(),
                });
                if !term.targets.iter().any(|t| t == target) {
                    term.targets.push(target.to_owned());
                }
            }
        };
        for item in characters.iter() {
            add(
                &item.internal_name,
                &item.display_name,
                &item.image,
                &item.keys,
            );
        }
        for item in weapons.iter() {
            add(
                &item.internal_name,
                &item.display_name,
                &item.image,
                &item.keys,
            );
        }
        let search = AhoCorasick::builder()
            .match_kind(MatchKind::LeftmostLongest)
            .build(names.keys())
            .map_err(std::io::Error::other)?;
        let catalog = Arc::new(Self {
            characters,
            weapons,
            search,
            terms: names.into_values().collect(),
        });
        *last = Some(Arc::clone(&catalog));
        Ok(catalog)
    }
}

fn short_name_boundary(input: &str, offset: usize) -> bool {
    let (left, right) = input.split_at(offset);
    let Some(a) = left.as_bytes().last() else {
        return true;
    };
    let Some(b) = right.as_bytes().first() else {
        return true;
    };
    !a.is_ascii_alphabetic()
        || !b.is_ascii_alphabetic()
        || (a.is_ascii_lowercase() && b.is_ascii_uppercase())
}

impl Matcher {
    pub(crate) fn new(game: &dyn Game) -> std::io::Result<Self> {
        Ok(Self {
            catalog: Catalog::for_game(game)?,
            hits: HashMap::new(),
        })
    }

    pub(crate) fn record(&mut self, source: Evidence, input: &str) {
        let text = normalize(input);
        for found in self.catalog.search.find_iter(&text) {
            let id = found.pattern().as_usize();
            let term = &self.catalog.terms[id];
            // hu、lan 等短别名不应从 shadow、chunk、plane 中间命中。
            // 单字中文名也仅在独立出现时采信，避免普通说明文字造成误判。
            let word = &text[found.range()];
            if word.is_ascii() && word.len() <= 4 {
                if !short_name_boundary(input, found.start())
                    || !short_name_boundary(input, found.end())
                {
                    continue;
                }
            } else if word.chars().count() == 1
                && (text[..found.start()]
                    .chars()
                    .next_back()
                    .is_some_and(char::is_alphabetic)
                    || text[found.end()..]
                        .chars()
                        .next()
                        .is_some_and(char::is_alphabetic))
            {
                continue;
            }
            for target in &term.targets {
                let Some(hit) = self.hits.get_mut(target) else {
                    self.hits.insert(target.clone(), (source, id, 1));
                    continue;
                };
                if source < hit.0 {
                    *hit = (source, id, 0);
                }
                if source == hit.0 {
                    hit.2 += 1;
                }
            }
        }
    }

    pub(crate) fn finish(self) -> Vec<ImportCandidate> {
        let mut hits: Vec<_> = self.hits.into_iter().collect();
        hits.sort_by(|(a, (s, _, n)), (b, (t, _, m))| s.cmp(t).then(m.cmp(n)).then(a.cmp(b)));
        hits.into_iter()
            .take(5)
            .map(|(target, (source, id, _))| ImportCandidate {
                target,
                source,
                keyword: self.catalog.terms[id].keyword.clone(),
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::games::adapter;

    #[test]
    fn evidence_orders_candidates_and_deduplicates_aliases() {
        let mut matcher = Matcher::new(adapter("hsr")).unwrap();
        matcher.record(Evidence::Ini, "KafkaBody KafkaBody");
        matcher.record(Evidence::Name, "流萤_Summer");
        matcher.record(Evidence::Path, "FIREFLY_Dress");
        let result = matcher.finish();
        assert_eq!(result.len(), 2);
        assert_eq!(result[0].target, "Firefly");
        assert_eq!(result[0].source, Evidence::Name);
        assert_eq!(result[0].keyword, "流萤");
        assert_eq!(result[1].target, "Kafka");
    }

    #[test]
    fn short_names_follow_resource_word_boundaries_without_leaking_between_imports() {
        let game = adapter("genshin");
        let mut first = Matcher::new(game).unwrap();
        first.record(Evidence::Ini, "[TextureOverrideXiaoBody]");
        let mut second = Matcher::new(game).unwrap();
        second.record(Evidence::Path, "MonaHairBlend.buf");
        second.record(Evidence::Text, "chunk plane shadow 钢琴");
        let first = first.finish();
        let second = second.finish();
        assert_eq!(first.len(), 1);
        assert_eq!(first[0].target, "Xiao");
        assert_eq!(second.len(), 1);
        assert_eq!(second[0].target, "Mona");
    }

    #[test]
    fn separates_weapons_and_ignores_partial_short_aliases() {
        let mut matcher = Matcher::new(adapter("genshin")).unwrap();
        matcher.record(Evidence::Name, "Staff_of_Homa-V2");
        matcher.record(Evidence::Ini, "chunk shadow plane texture");
        let result = matcher.finish();
        assert_eq!(result.len(), 1);
        assert_eq!(result[0].target, "Staff of Homa");
    }
}
