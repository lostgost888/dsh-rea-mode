# Changelog

[简体中文](../CHANGELOG.md) · [Home](README.en.md) · [Usage details](DETAIL.en.md)

## 0.4.2 · Missing delegation tool fix

I fixed a bug that could keep you from handing a task to REA even with cross-mode dispatch enabled. The same permission limits still apply.

## 0.4.1 · Dispatch limits and startup diagnostics

- `subagent_rea` checks the effective depth limit of the source `subagent` instance. It refuses delegation if the source forbids it, authorization changes during approval, or the original instance cannot be verified.
- Settings explains why OPS was skipped and distinguishes module resolution, preset configuration, and verification in a current REA session. Replacing the active OPS entry invalidates the old binding.
- If a saved stdio path or npm cache entry stops working, Settings explains how to rescan and select a trusted launcher. No external installation or saved configuration is migrated automatically.

## [0.4.0](https://github.com/lostgost888/dsh-rea-mode/releases/download/v0.4.0/RELEASE.en.md) · First public release

- Each **REA** session on Windows x64 connects independently to local analysis tools.
- Start sessions manually or delegate REA tasks from authorized root sessions. DSH handles model selection.
- Use native PTC with optional OPS tools. In Settings, check connections, review session status, or confirm component installations and updates.
