# Infinity Personal — 可读扩展源码（`clean/`）

本目录是由 `rebuild/` 经 Babel 全量排版与作用域重命名生成的**可读、可加载、可逐字节复现**的扩展源码，用于查阅实现细节与评审前端补丁 diff。

## 使用与修改原则

- **本地加载**：启动后端（`cd ../backend && ./start.sh`）后，在 `chrome://extensions` 中以开发者模式加载本目录即可运行。
- **不要只改这里**：`clean/` 属于确定性生成产物，运行 `bash ../scripts/regenerate-clean.sh` 会从 `original/` 重新生成并覆盖本目录。
  - 临时实验可直接修改 `clean/` 并重载扩展；
  - **长期改动**请写入 `../scripts/patch.py`、`../scripts/patch_sites.py`、`../scripts/web-src/` 或 `../scripts/rename-*.mjs`，再重新生成。
- **重命名边界**：文件内局部变量已按作用域重命名；跨 chunk 导出键与共享单字母属性保持原样，导出映射表见 [../docs/reference/client-config.md](../docs/reference/client-config.md)。

完整开发与测试说明见 [../docs/development.md](../docs/development.md)。
