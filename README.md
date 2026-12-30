# REA 分析模式

[English](docs/README.en.md) · [使用详情](docs/DETAIL.md) · [更新记录](CHANGELOG.md) · [v0.4.0 发行说明](https://github.com/lostgost888/dsh-rea-mode/releases/tag/v0.4.0)

在 [DeepSeek Harness（DSH）](https://github.com/deepseek-ai/deepseek-harness) 中新建 **REA** 会话，使用本机的分析工具。每个 REA 会话都有独立连接，普通对话不会加载这套工具。你可以直接在 DSH 中选择模型，不需要为 REA 另装指定的模型接入插件。

## 准备工作

- **系统：** Windows x64，DSH 需提供原生 PTC（程序化工具调用）。[查看兼容范围](docs/DETAIL.md#兼容性与验证)
- **必需：[REA](https://github.com/morluto/rea)** 提供本机分析工具。已有可信安装可直接使用；通过设置页安装时，需先准备 [Node.js](https://nodejs.org/en/download) 和 npm/npx。也可参考 [REA 官方指南](https://rea.tools/get-started/)。
- **可选：[DSH OPS](https://github.com/T-Auto/dsh-ops)** 提供增强工具。「OPS 联动（可选）」中的「联动 OPS」默认开启，但不代表 OPS 已安装或可用。插件不会自动安装 OPS；未安装、已停用或关闭联动时，REA 使用 DSH 原生 PTC。

## 开始使用

在 **插件 → 添加插件** 中输入 `@lostgost/dsh-rea-mode`，安装并启用。安装指定版本时，请以 [npm 上已发布的版本](https://www.npmjs.com/package/@lostgost/dsh-rea-mode?activeTab=versions) 为准；`@lostgost/dsh-rea-mode@0.4.1` 仅在该版本发布后可用。

1. 打开 **设置 → REA 分析模式 → 本机组件**。未找到 REA 时，点击「安装」，核对来源后在 DSH 和本机弹窗中确认。
2. 点击「启动本地连接检测」。这一步只检查本地连接，不调用模型。
3. 新建会话，选择 **REA** 预设。回到设置页点击「重新扫描」，查看实际会话验证结果。使用 OPS 时，请同时检查「当前后端」和「OPS 联动状态」；仅装配成功不代表会话已通过验证。

「启用跨模式派发」默认开启，允许来源默认为 `standard`、`ptc` 和 `cordis`。可在「派发来源」调整或关闭；只有满足条件且获准的根会话才会获得 `subagent_rea` 入口。**插件只指定 REA 预设，模型和思考强度由 DSH 管理。** [了解派发与权限](docs/DETAIL.md#会话与派发)

## 权限、费用和卸载

安装组件需要联网。执行任务时，DSH 可能把任务内容和工具结果发给所选模型供应商，消耗额度或产生费用。REA 遵循会话文件权限；Windows 文件限制不能完全隔离读取和网络访问。

卸载前请结束 REA 任务。移除插件不会删除外部组件或会话历史。[查看清理方法](docs/DETAIL.md#存储和清理)

## 源码测试与许可

在源码目录运行 `npm test`。测试使用支持 `node:module` 的 `registerHooks` 的 Node.js 和合成数据，不启动 DSH、REA 或真实模型。

本插件以 [MIT](LICENSE) 许可发布，版权归 lostgost。REA、DSH、OPS 及外部引擎不随本包分发，并分别遵循各自项目的许可。
