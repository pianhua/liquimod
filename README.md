# LiquiMod

面向 Windows 的高性能 3Dmigoto / XXMI Mod 管理器。基于 Rust、Tauri 2 与 Svelte 5 构建，专注于解决传统 3Dmigoto 工作流中的内存膨胀、目录污染、繁琐配置与视觉陈旧问题。

[![Latest Release](https://img.shields.io/github/v/release/pianhua/liquimod?include_prereleases&label=Release&color=2563eb)](https://github.com/pianhua/liquimod/releases)
[![CI Status](https://img.shields.io/github/actions/workflow/status/pianhua/liquimod/ci.yml?branch=main&label=CI)](https://github.com/pianhua/liquimod/actions/workflows/ci.yml)
[![Platform](https://img.shields.io/badge/Platform-Windows%2010%20%2F%2011%20x64-0284c7)](https://github.com/pianhua/liquimod/releases)
[![Rust](https://img.shields.io/badge/Rust-2021%20Edition-dea584?logo=rust&logoColor=white)](https://www.rust-lang.org/)
[![Tauri](https://img.shields.io/badge/Tauri-v2-24c8db?logo=tauri&logoColor=white)](https://tauri.app/)
[![Svelte](https://img.shields.io/badge/Svelte-v5-ff3e00?logo=svelte&logoColor=white)](https://svelte.dev/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind-v4-38bdf8?logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![License](https://img.shields.io/badge/License-MIT-emerald.svg)](LICENSE)

---

## 核心优势

- **Rust 原生性能与超低内存驻留**
  全栈底层由 Rust + SQLite 构建，严格管理内存生命周期与异步任务，从根源杜绝长时间后台运行的内存泄漏与卡顿，毫秒级完成海量 Mod 库的索引与对账。
- **Junction 目录解耦与零拷贝部署**
  基于 NTFS / ReFS 目录联接（Junction）实现实体 Mod 的极速即时挂载。Mod 资产不必全部堆积在 3Dmigoto 的 `Mods` 文件夹内；支持将资产存放在独立工作区或直接关联外部已有目录，零磁盘冗余占用，绝不修改、移动或污染原始文件。
- **内嵌 XXMI 运行态与一键启动更新**
  内置 XXMI 运行管理与权限分离助手，支持同步和更新 3Dmigoto 组件。游戏运行时可点击顶栏的「热重载」或手动按 `F10` 刷新。启停 Mod 不会自动发送 `F10`。
- **多游戏独立仓库与武器图鉴**
  支持《崩坏：星穹铁道》与《原神》切换使用：每款游戏拥有独立的 Mod 仓库、3Dmigoto 工作区、核心套件（SRMI / XXMI / GIMI）与内置角色/武器图鉴，数据互不干扰。
- **角色库、武器图鉴与图片预览**
  在立绘卡片和紧凑列表之间切换，按属性、武器类型或是否拥有 Mod 筛选。打开图片预览后，可用滚轮缩放、拖动查看细节、按左右方向键翻页。

## 常用操作

### 智能批量导入

1. 在「导入 Mod → 批量导入」中分次添加文件夹、ZIP、7z 和 RAR，也可以一次拖入多个来源。每个文件夹或压缩包作为一个 Mod 处理，合集不会自动拆分。
2. 在清单中核对角色、武器或分类。点击「待处理」可集中处理多目标、密码、重名和分析失败的项目。「设置目标」只修改当前筛选中已勾选且分析成功的项目，「恢复识别」可以撤回手动指定。
3. 确认前可以取消，清单分析只使用临时目录。确认后按顺序安装选中项，遵循「安装后自动启用」设置。可停止后续导入，展开明细后可单项撤销或重新核对失败项。

选择了具体安装目标时，直接拖入或选择单个来源仍会快捷安装。需要先核对时，请从「批量导入」进入。要让文件留在原位置，请使用「连接外部目录」。

### 多标签与组合筛选

- 在 Mod 详情中点「添加标签」，或右键选择「编辑标签」。输入名称，按 `Enter` 新建并选中，最后点「保存标签」。每个标签最多 24 个字符。
- 多选后点工具栏的「标签」。半选表示只有部分 Mod 带有该标签，连续点击可以依次全部添加、全部移除、恢复原样。未改动的标签保持原样。筛选后仍会处理隐藏的已选项，保存前请核对数量。
- 打开启用状态旁的「筛选」，用「全部满足」找出同时带有多个标签的 Mod，用「满足任一」找出至少带有其中一个标签的 Mod。「无标签」方便整理刚导入的内容。还可以叠加名称或标签关键词、启用状态、托管或外部来源和「仅看喜爱」。
- 跨角色和分类查找时，按 `Ctrl + K` 输入标签名，或切到「Mod」范围组合筛选。面板内的标签数量按当前范围统计。超过 60 项的搜索结果可用 `Page Up` 和 `Page Down` 翻页。
- 「筛选 → 管理标签」可以新建、重命名或删除当前仓库的标签。删除前会显示受影响的 Mod 数量，删除只移除标签及其关联。原文件、所属分类和启停状态都会保留。

### 快捷键

| 操作 | 快捷键 |
| --- | --- |
| 全局搜索角色、武器、Mod、标签、分类和操作 | `Ctrl + K` |
| 搜索当前列表 | `Ctrl + F` |
| 逐项多选、连续选择、全选当前 Mod 列表 | `Ctrl + 单击`、`Shift + 单击`、`Ctrl + A` |
| 在图鉴中移动焦点 | 方向键、`Home`、`End` |
| 后退、前进 | `Alt + ←`、`Alt + →` |
| 取消拖动或关闭当前浮层 | `Esc` |

在「设置 → 通用偏好」中可以预览亮色、暗色或选择跟随系统，也可以展开完整的常用快捷键列表。前端开发与验证步骤见[界面回归测试](app/tests/README.md)。

---

## 环境要求

- **操作系统**：Windows 10 / 11 x64
- **系统组件**：Microsoft Edge WebView2 Evergreen Runtime
- **文件系统**：LiquiMod 数据目录需与 3Dmigoto `Mods` 目录位于同一 NTFS 或 ReFS 驱动器卷（用于支持 Junction 目录联接）

---

## 致谢与参考 (Acknowledgements)

LiquiMod 在核心架构设计与工作流实现中，借鉴了以下社区优秀开源项目的思路与实践：

- [**XXMI-Launcher**](https://github.com/SpectrumQT/XXMI-Launcher) *(GPL-3.0)* — 在 XXMI 注入生命周期、进程协同与启动器调度架构上提供了重要参考。
- [**JASM**](https://github.com/Jorixon/JASM) *(GPL-3.0)* — 在 3Dmigoto Mod 目录管理模式与索引对账逻辑上提供了参考思路。
- [**SSMT4-Alpha**](https://github.com/StarBobis/SSMT4-Alpha) *(GPL-3.0)* — 在 Mod 变体结构解析与游戏适配器设计上提供了参考。

---

## 免责声明 (Disclaimer)

1. **工具定位**：LiquiMod 仅为面向本地文件系统的**纯本地 Mod 资产管理器与目录调度工具**。
2. **非协助制作**：本项目本身**不包含、不分发、不生成、亦不协助制作**任何违反游戏开发商 / 运营商用户协议、服务条款或版权保护机制的游戏资产与 Mod 内容。
3. **无官方隶属**：本项目与 HoYoverse、miHoYo、3Dmigoto 官方或 XXMI 团队无任何商业合作或官方隶属关系。使用者在使用第三方 Mod 或相关工具时，应自行承担相应风险并遵守相关法律法规及游戏许可协议。

---

## 开源许可证

本项目基于 [MIT License](LICENSE) 协议开源。
