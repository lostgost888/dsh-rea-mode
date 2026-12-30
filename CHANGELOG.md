# 更新记录

[English](docs/CHANGELOG.en.md) · [首页](README.md) · [使用详情](docs/DETAIL.md)

## 0.4.1 · 派发限制与启动诊断

- `subagent_rea` 核对来源 `subagent` 实例的有效委派深度。来源禁止委派、等待审批时权限变化或无法确认原实例时，拒绝派发。
- 设置页说明为什么未使用 OPS，区分模块可解析、预设已装配和当前 REA 会话验证。已接入的 OPS 主行被替换后，旧绑定停止工作。
- 旧 stdio 路径或 npm 缓存入口失效时，提示如何重新扫描和选择可信启动器。不自动改动外部安装或已保存配置。

## [0.4.0](https://github.com/lostgost888/dsh-rea-mode/releases/tag/v0.4.0) · 首次公开发行

- 在 Windows x64 上使用 **REA** 预设，每个会话独立连接本机分析工具。
- 可以手动创建会话，也可以从获准的根会话派发 REA 子任务。模型选择由 DSH 负责。
- 支持原生 PTC 和可选的 OPS 增强。在设置页检查连接、查看会话状态，或确认安装和更新外部组件。
