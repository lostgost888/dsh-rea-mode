# REA analysis mode

[简体中文](../README.md) · [Usage details](DETAIL.en.md) · [Changelog](CHANGELOG.en.md) · [v0.4.0 release notes (English)](https://github.com/lostgost888/dsh-rea-mode/releases/download/v0.4.0/RELEASE.en.md)

Start an **REA** session in [DeepSeek Harness (DSH)](https://github.com/deepseek-ai/deepseek-harness) to use analysis tools on your computer. Each REA session has its own connection. Regular chats do not load the analysis tools. Choose your model in DSH; REA does not require a particular model provider plugin.

## Requirements

- **System:** Windows x64 and DSH with native Programmatic Tool Calling (PTC). [Check compatibility](DETAIL.en.md#compatibility-and-verification)
- **Required: [REA](https://github.com/morluto/rea)** provides the local analysis tools. Use an existing trusted installation or install it from Settings with [Node.js](https://nodejs.org/en/download) and npm/npx. See the [REA setup guide](https://rea.tools/get-started/).
- **Optional: [DSH OPS](https://github.com/T-Auto/dsh-ops)** adds tools. **Use OPS when available** under **OPS integration (optional)** is on by default. This setting doesn't mean OPS is installed or usable. The plugin doesn't install OPS; if OPS is missing or disabled, or the integration is off, REA uses native DSH PTC.

## Get started

Enter `@lostgost/dsh-rea-mode` in **Plugins → Add plugin**, then install and enable it. To pin a version, check the [published versions on npm](https://www.npmjs.com/package/@lostgost/dsh-rea-mode?activeTab=versions). `@lostgost/dsh-rea-mode@0.4.1` works only after that version is published.

1. Open **Settings → REA analysis mode → Local components**. If REA is missing, select **Install**, review the source and confirm both in DSH and in the local dialog.
2. Select **Start local connection check**. This tests the local connection without calling a model.
3. Start a new session with the **REA** preset. Return to Settings and select **Rescan** to see the session check results. If you use OPS, check both **Current backend** and **OPS integration status**. A configured integration is not yet a verified session.

**Enable cross-mode dispatch** is on by default, with `standard`, `ptc`, and `cordis` selected as sources. Change the selection or turn off delegation under **Dispatch sources**. Only eligible, authorized root sessions get the `subagent_rea` entry. **The plugin selects the REA preset. DSH handles the model and reasoning effort.** [How delegation works](DETAIL.en.md#sessions-and-delegation)

## Permissions, costs, and removal

Installing components requires network access. When you run a task, DSH may send task content and tool results to the selected model provider, consuming quota or incurring charges. REA follows the session's file permissions. Windows file restrictions do not fully isolate reads or network access.

End REA tasks before uninstalling. Removing this plugin does not delete external components or session history. [Cleanup instructions](DETAIL.en.md#storage-and-cleanup)

## Source tests and license

Run `npm test` from the source directory with a Node.js version that supports `registerHooks` in `node:module`. The tests use synthetic data and do not start DSH, REA, or a live model.

This plugin is [MIT licensed](../LICENSE), copyright lostgost. REA, DSH, OPS, and external engines are not distributed with this package and remain under their respective licenses.
