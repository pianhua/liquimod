#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub enum ModStorageKind {
    Managed,
    External,
}

impl ModStorageKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Managed => "managed",
            Self::External => "external",
        }
    }

    pub fn from_db(value: &str) -> Self {
        if value.eq_ignore_ascii_case("external") {
            Self::External
        } else {
            Self::Managed
        }
    }
}

#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct ModEntry {
    pub id: i64,
    pub character: String,
    pub name: String,
    pub rel_path: String,
    pub enabled: bool,
    pub installed_at: i64,
    /// 目录总字节数；-1 = 未统计
    pub size_bytes: i64,
    /// 文件数；-1 = 未统计
    pub file_count: i64,
    /// 所属自定义分类；None = 角色视图（默认）
    pub category_id: Option<i64>,
    /// Mod 备忘与备注
    pub note: Option<String>,
    /// 自定义封面图片相对路径；None = 自动探测
    pub cover_image: Option<String>,
    /// 是否标为喜爱（置顶）
    pub is_favorite: bool,
    /// 自定义排序序号（拖拽排序）
    pub sort_order: i64,
    /// 当前选择的变体目录；无变体时为 None
    pub active_variant: Option<String>,
    /// 托管 Mod 位于 Library 内；外部 Mod 仅保存绝对源路径。
    pub storage_kind: ModStorageKind,
    pub source_path: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Preset {
    pub id: i64,
    pub name: String,
    pub created_at: i64,
}

/// 预览只提供辨认条目所需的信息，不暴露路径或可用于执行部署的 ID。
#[derive(Debug, PartialEq, serde::Serialize)]
pub struct PresetMod {
    pub name: String,
    pub character: String,
    pub category: Option<String>,
}

#[derive(Debug, Default, PartialEq, serde::Serialize)]
pub struct PresetPreview {
    pub enable: Vec<PresetMod>,
    pub disable: Vec<PresetMod>,
    /// 清单中已启用的条目。不含清单外保持禁用的 Mod。
    pub unchanged: Vec<PresetMod>,
    pub missing: i64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Category {
    pub id: i64,
    pub name: String,
    pub ord: i64,
    /// 固定分类的内部标识（lightcone/portrait/scene/npc/other）；None = 用户自定义分类
    pub kind: Option<String>,
    pub mod_count: i64,
}
