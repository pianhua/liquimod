# RAR 测试文件

`version.rar` 和 `crypted.rar` 原样取自本项目的依赖 [unrar 0.5.8](https://crates.io/crates/unrar/0.5.8) 的 `data` 目录。按随附的 [MIT 许可](./LICENSE-MIT) 使用。压缩包只用于验证归档导入，未打入应用。

普通样本包含 `VERSION`。加密样本使用上游 `tests/crypted.rs` 公开的测试口令 `unrar`，内含一份 `.gitignore`。测试只写入独立临时目录。
