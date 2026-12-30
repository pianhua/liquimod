# LiquiMod

面向 Windows 的 3Dmigoto / XXMI Mod 管理器。使用 Rust、Tauri 2 与 Svelte 5 构建，支持按游戏管理本地仓库、批量导入、标签检索和预设切换。

[![Latest Release](https://img.shields.io/github/v/release/pianhua/liquimod?include_prereleases&label=Release&color=2563eb)](https://github.com/pianhua/liquimod/releases)
[![CI Status](https://img.shields.io/github/actions/workflow/status/pianhua/liquimod/ci.yml?branch=main&label=CI)](https://github.com/pianhua/liquimod/actions/workflows/ci.yml)
[![Platform](https://img.shields.io/badge/Platform-Windows%2010%20%2F%2011%20x64-0284c7)](https://github.com/pianhua/liquimod/releases)
[![Rust](https://img.shields.io/badge/Rust-2021%20Edition-dea584?logo=rust&logoColor=white)](https://www.rust-lang.org/)
[![Tauri](https://img.shields.io/badge/Tauri-v2-24c8db?logo=tauri&logoColor=white)](https://tauri.app/)
[![Svelte](https://img.shields.io/badge/Svelte-v5-ff3e00?logo=svelte&logoColor=white)](https://svelte.dev/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind-v4-38bdf8?logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![License](https://img.shields.io/badge/License-MIT-emerald.svg)](LICENSE)

---

## 支持范围

| 游戏 | 目录标识 | 默认仓库（相对数据根） | 运行核心 | 游戏主程序 |
| --- | --- | --- | --- | --- |
| 崩坏：星穹铁道 | `hsr` | `Library` | SRMI | `StarRail.exe` |
| 原神 | `genshin` | `Games/genshin/Library` | GIMI | `YuanShen.exe` 或 `GenshinImpact.exe` |
| 绝区零 | `zzz` | `Games/zzz/Library` | [ZZMI](https://github.com/leotorrez/ZZMI-Package/releases) | `ZenlessZoneZero.exe` |
| 鸣潮 | `wuwa` | `Games/wuwa/Library` | [WWMI](https://github.com/SpectrumQT/WWMI-Package/releases) | `Wuthering Waves.exe` 或 `WutheringWaves.exe` |

四款游戏均提供资源管理、部署、原版启动、模组启动、官方启动器入口和手动热重载。新接入的两款游戏已核对上游套件、工作区和图鉴，真实游戏中的启动、渲染和热重载效果仍待实机验收。

切换游戏时会切换索引、标签、分组、预设和回收站。每款游戏使用独立目录。已设置自定义位置的仓库沿用原路径。便携版在程序目录的 `config/config.json` 保存配置。

《绝区零》和《鸣潮》原有仓库会沿用角色目录、索引与预设，首次升级保持自动启用关闭。内置离线词库覆盖 72 名代理人和 60 名共鸣者，导入预览可手动更正。角色名可参照[绝区零角色介绍](https://zzz.mihoyo.com/character)、[鸣潮角色介绍](https://wutheringwaves.kurogames.com/en/main/role)、[绝区零英文名](https://www.prydwen.gg/zenless/characters/)和[鸣潮中英文名](https://wuwatracker.com/zh-CN/characters)。

部署使用同卷 NTFS 或 ReFS 目录联接。路径不符合条件时，请先迁移仓库。支持运行组件的游戏在运行期间可以启停已有 Mod，禁用时保留运行副本至退出。安装、移动、卸载、切换变体、应用预设和修复部署等操作需先退出游戏。多项启用会按偏好提示风险，热重载由用户手动触发。

## 常用操作

### 配置游戏

1. 在「设置 → 游戏配置」切换游戏，自动探测或选择上表中的原始程序。若曾重命名，请恢复官方文件名。《绝区零》需保留同目录的 `ZenlessZoneZero_Data`。《鸣潮》需保留完整的 `Client/Binaries/Win64` 目录，模组启动使用 DirectX 11，原版启动不附加图形参数。
2. 打开「设置 → 运行组件」。首次使用《绝区零》或《鸣潮》时，核对并确认安装对应的 ZZMI 或 WWMI。应用会重新核对上游版本、校验签名并检查文件。运行组件和 XXMI 均显示「文件齐全」后再尝试模组启动。游戏运行期间不能替换组件。
3. 「设置 → 连接与数据」可手动检查并同步[角色图鉴](https://github.com/Moonholder/JASM-GameAssets)。图鉴按游戏记录版本，重试会复用校验通过的文件。同步完成后，滚动到相应位置即可查看本地立绘。断网时仍可使用内置角色名和本地仓库。

如果检查组件时遇到 GitHub 请求限流，请按界面提示等待后再手动检查。应用不会自动重试安装或跳过签名校验。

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

### 回收站、整理和分组

- **回收站**　卸载托管 Mod 会移入当前仓库的本地回收站，仍占用磁盘空间。在「仓库管理 → 回收站」按原位置恢复，恢复后保持停用。目标重名或内容校验异常时会停止恢复。永久删除时需单独输入完整名称。外部 Mod 仅断开连接，源文件留在原处。
- **智能整理**　在「仓库管理 → 智能整理」核对识别依据、勾选要移动的项目并确认。仅处理托管目录，散落文件保留原位。跨角色移动会解除旧角色的外观分区，标签和合集保留。若需撤回，可把已移动项改回原角色后重新指定分区。
- **Mod 合集**　把跨角色、同系列的 Mod 放在一起，同一项可加入多个合集。多选后可从右键菜单「整理到分组」创建。
- **外观分区**　按同一角色的服装或形态分区。每个 Mod 同时只属于一个分区。删除分区或合集只解除关联，保留文件、标签和启停状态。

### 预设管理与按键

在「仓库管理 → 预设管理」编辑成员、备注，或导出和导入 JSON 清单。清单只包含预设信息与成员引用，不包含 Mod 文件。导入时核对未匹配的成员，保存后按需应用。应用预设或「全部停用」会影响整个仓库，请检查启停差异。建议勾选另存当前启用清单，需要恢复时再应用该备份。

在「仓库管理 → 按键管理」中可以检索整库，或从 Mod 详情进入，只看当前 Mod 的绑定。

1. 输入角色名、Mod 名、别名或组合键。空格分隔的词需要同时命中。用 `Ctrl+Shift+Q` 精确查找同一组按键，修饰键可以换序。手柄可按 `XB_RIGHT_SHOULDER` 或「手柄 RB」搜索。
2. 选择「同键」查看与其他 Mod 共用按键的绑定。「同时启用」只显示与另一项已启用 Mod 共用同一按键的已启用绑定。主键和回退键分别统计，同一 Mod 重复声明只计一次。
3. 点击键帽查看整个仓库使用该键的 Mod，点击 Mod 名可定位到仓库条目。按 `Esc` 可逐层退出编辑、清空当前搜索或返回上一层筛选。
4. 在「详情」里设置本地别名，清空并保存即可恢复原名。别名只保存在当前仓库，不会改写 INI 或模拟按键。

每个 Mod 最多显示 2,048 组绑定，整库最多 12,000 组。来源离线、未完整读取或达到上限时，界面会提示结果不完整。同键、Hash 和变量冲突只用于排查，实际效果还与 INI 条件等有关。

### 置顶小窗和托盘

从标题栏打开独立置顶小窗，可搜索并查看 Mod，支持部署的游戏还可切换启停。小窗显示效果取决于游戏的窗口模式。按 `Esc` 先清空搜索，再关闭小窗。

在「设置 → 通用偏好 → 桌面与小窗」可开启关闭主窗口时最小化到托盘，或选用 `Ctrl + Alt + M` 等全局快捷键来显示或隐藏小窗。两项默认关闭。启用常驻后可从托盘菜单退出程序。

### 手动更新

在「设置 → 关于」点击「检查更新」，从 [LiquiMod 官方发布页](https://github.com/pianhua/liquimod/releases)获取版本和包信息。测试版会包含预发布版本。选定安装程序或便携版后，程序会核对文件大小和 SHA-256，点击文件夹按钮复核并定位。先备份配置和仓库，退出游戏和程序，再手动安装或解压到新目录。

开发构建可能与已发布版本共用版本号。重装同版本官方包会替换本地构建，请先确认来源。更新包在程序目录的 `Downloads/Updates` 下，程序不会自动执行安装包。

### 在线资源

1. 打开「导入 Mod → 在线资源」或「仓库管理 → 在线资源」。粘贴可信的 HTTPS 目录文件地址，点击「读取目录」。目录需与当前游戏匹配。仅支持标准 HTTPS 端口，地址不得包含账户凭据、片段或内网主机。
2. 搜索标题、作者或文件名，核对实际下载域名。点击文件名查看 SHA-256 和来源。下载队列按顺序处理，可以取消、失败重试或关闭面板后继续。切换游戏、仓库或重新读取成功会清空旧队列，已完成的文件保留在程序目录的 `Downloads/<游戏标识>` 下。
3. 校验完成后点「导入预览」，也可在队列中批量预览。程序会复核下载结果，在确认前不写入仓库。摘要只能验证文件与目录声明一致，使用前仍需判断目录和作者是否可信。

#### 生成自己的资源目录

把允许共享的 ZIP、7z 或 RAR 放入单独文件夹，使用 Windows PowerShell 5.1 或 PowerShell 7 在源码根目录运行目录生成脚本。

```powershell
.\scripts\build_catalog.ps1 -InputDirectory 'D:\ModsToShare' -Game zzz -Title '我的绝区零资源'
```

脚本只读取所选文件夹第一层的可见压缩包，计算字节数与 SHA-256，在同目录新建 `catalog.json`。遇到链接、重复内容或已有同名输出时会停止。可用 `-OutputName catalog-v2.json` 指定新文件名。脚本不会上传文件。核对后，仅把目录文件和清单列出的资源按相对位置放到自己的 HTTPS 站点。

| 字段 | 格式与限制 |
| --- | --- |
| `format`、`version` | 固定为 `"liquimod.catalog"` 和数字 `1`。UTF-8 JSON，无 BOM，最大 1 MiB |
| `game`、`title`、`items` | 使用上表中的游戏标识。目录标题最多 80 字，资源数组最多 500 项 |
| `items[].title`、`filename`、`url` | 标题最多 100 字。文件名最多 100 个 UTF-16 码元，包含扩展名，不含路径。链接可为相对地址或 HTTPS 地址 |
| `items[].bytes`、`sha256` | 正整数字节数，最大 2 GiB。摘要为 64 位十六进制字符串，同一目录不允许重复 |
| `items[].author`、`description` | 可选，分别最多 60、300 字。只支持表内字段和纯文本 |

### 快捷键

| 操作 | 快捷键 |
| --- | --- |
| 全局搜索角色、武器、Mod、标签、分类和操作 | `Ctrl + K` |
| 搜索当前列表 | `Ctrl + F` |
| 逐项多选、连续选择、全选当前 Mod 列表 | `Ctrl + 单击`、`Shift + 单击`、`Ctrl + A` |
| 在图鉴中移动焦点 | 方向键、`Home`、`End` |
| 后退、前进 | `Alt + ←`、`Alt + →` |
| 取消拖动或关闭当前浮层 | `Esc` |

在「设置 → 通用偏好 → 界面主题」中可以选择「经典」或「液态玻璃（实验性）」。首次使用与从旧版升级时默认使用经典风格。液态玻璃为主窗口和置顶小窗增加半透明表面、指针反光与切换动画。选择「经典」即可恢复。两种风格都支持跟随系统、亮色和暗色，切换游戏时会保留偏好。

通用偏好中还可以展开完整的常用快捷键列表。前端开发与验证步骤见[界面回归测试](app/tests/README.md)。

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
