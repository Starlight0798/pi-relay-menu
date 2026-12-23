# Changelog

## v0.5.0

- Toggle between the last two relays per provider with `/relay last` or the home menu. History survives restarts.
- Show recent manual diagnostics by scope and failure reason. No background probes.
- Guide first-time users through adding or importing relays, with bilingual help.
- Add read-only `/relay check` for duplicates, endpoint variants, mapping issues, HTTP and credential precedence.

## v0.4.0

- 默认简体中文；通过 `/relay language` 或「管理线路与设置 → 界面语言 / Language」切换英文，选择持久保存在 `settings.language`，无需迁移旧配置。
- Switch between Simplified Chinese (default) and English with `/relay language`. Added an [English guide](README.en.md) and localized menus, prompts, diagnostics and errors.

## v0.2.0

- `/relay` 直接切换，集成线路管理、Provider 概览、搜索、收藏、备注、排序、停用、复制和设置。状态栏跟随模型变化。
- 增加按站点分组的跨 Provider 批量操作，保留每条线路独立的凭据、路径、模型映射及高级配置。
- 增加手动网络、模型列表与最小模型请求诊断，区分凭据授权和费用确认，结果独立缓存 15 分钟。
- 增加导入预览、冲突另存、局部及脱敏导出、手动与自动备份、恢复，保留最近 10 份。
- 修复重名误选、编辑清空协议和旧密钥回显。增加 HTTP 风险确认、跨进程写锁、冲突检测、应用失败和写盘失败回滚。
- 保留 v1 配置格式和原有命令。插件已模块化，请安装完整仓库，不能仅下载 `index.ts`。安装或更新后请执行 `/reload`。
