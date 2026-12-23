# Changelog

## v0.6.0

- `/relay migrate` previews Pi’s `models.json` against an independent catalog. One confirmation backs up Relay and activates compatible providers; conflicts and unsupported groups are skipped with reasons. Keep skipped native entries and verify after restarting without the migrated entries. `/relay undo` restores the complete pre-migration Relay snapshot, not native files.
- `/relay models` manages chat, image and classifier definitions and overrides. Choose `inherit`, `merge` or `replace`. With custom models and no mode, v1 still replaces; v2 merges by type and ID. `/relay inspect` previews effective settings and sources with secrets hidden.
- `/relay export` writes a separate native file with at most one relay per provider. Review warnings and merge manually before restarting without Relay. It does not preserve switching, `modelMap` or `replace` semantics. `/relay transfer` remains the non-activating import path.
- Preserve `$NAME` and `${NAME}` references in v2 credentials and headers without expanding them during migration or native export. Guard against higher-priority credentials and forwarding native headers to a different endpoint. Protect backups and exports like the original files.

- `/relay migrate` 用独立模型目录预检 Pi 的 `models.json`，一次确认后备份 Relay 并启用兼容渠道；冲突或不支持的渠道整组跳过并说明原因。保留跳过项，暂时移除已迁移的原生条目后重启验证。`/relay undo` 恢复迁移前的完整 Relay 快照，不恢复原生文件。
- `/relay models` 管理聊天、图片、分类模型定义和覆盖项，可选 `inherit`、`merge`、`replace`。有自定义模型且未指定模式时，v1 仍默认替换，v2 按类型和 ID 合并。`/relay inspect` 脱敏预览生效配置和来源。
- `/relay export` 另存原生配置，每个渠道最多一条线路。核对警告并手动合并后，不加载扩展重启验证。原生格式不能保留线路切换、`modelMap` 或 `replace` 语义。`/relay transfer` 仍可只导入不启用。
- v2 凭据和请求头可保留 `$NAME` 和 `${NAME}` 引用，迁移和原生导出不展开。防范高优先级凭据冲突及原生请求头被转发到不同站点。备份和导出文件需与原配置同等保护。

## v0.5.0

- Toggle between the last two relays per provider with `/relay last` or the home menu. History survives restarts.
- Show recent manual diagnostics by scope and failure reason. No background probes.
- Guide first-time users through adding or importing relays, with bilingual help.
- Add read-only `/relay check` for duplicates, endpoint variants, mapping issues, HTTP and credential precedence.

## v0.4.0

- 默认简体中文；通过 `/relay language` 或「管理线路与设置 → 界面语言 / Language」切换英文，选择持久保存在 `settings.language`，无需迁移旧配置。
- Switch between Simplified Chinese (default) and English with `/relay language`. Added an [English guide](README.md) and localized menus, prompts, diagnostics and errors.

## v0.2.0

- `/relay` 直接切换，集成线路管理、Provider 概览、搜索、收藏、备注、排序、停用、复制和设置。状态栏跟随模型变化。
- 增加按站点分组的跨 Provider 批量操作，保留每条线路独立的凭据、路径、模型映射及高级配置。
- 增加手动网络、模型列表与最小模型请求诊断，区分凭据授权和费用确认，结果独立缓存 15 分钟。
- 增加导入预览、冲突另存、局部及脱敏导出、手动与自动备份、恢复，保留最近 10 份。
- 修复重名误选、编辑清空协议和旧密钥回显。增加 HTTP 风险确认、跨进程写锁、冲突检测、应用失败和写盘失败回滚。
- 保留 v1 配置格式和原有命令。插件已模块化，请安装完整仓库，不能仅下载 `index.ts`。安装或更新后请执行 `/reload`。
