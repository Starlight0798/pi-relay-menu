# 常见问题

[pi-relay-menu](../README.zh-CN.md) · [English](troubleshooting.md)

先运行 `/relay check` 离线检查。发请求前，可用 `/relay inspect` 核对协议、模型 ID 和各项设置的来源。

## 切换后，对话为什么还在用旧站点？

1. 用 `/model` 核对当前渠道。给 `openai` 换线路不会影响正在用 `anthropic` 模型的对话。只浏览或仅保存线路也不会切换。
2. 在有问题的终端中打开 `/relay`。如果提示与磁盘不同，选「核对已保存的选择」，对比后再决定是否同步。即使线路同名，两个终端的设置也可能不同。
3. 如果 `/relay last` 没有可安全回切的记录，请手动选线。`/relay use` 需要精确匹配已启用的线路名。用 `/relay manage` 找到已停用的线路。详见[切换与快捷键](usage.zh-CN.md)。

## 找不到自定义模型，或站点不认模型 ID

- 先为自定义渠道切换到一条线路，再查看 `/model`。在 `/relay models` 中，`inherit` 会隐藏自定义定义，`replace` 会隐藏未列出的内置模型。两者都要时用 `merge`。
- 假设 Pi 中的 `chat-large` 在某个网关叫 `team/chat-large`，用 `/relay map` **只给这条线路**添加 `chat-large` → `team/chat-large` 映射，不必改共享定义。用 `/relay inspect` 核对发往站点的 ID。
- 站点不提供模型列表也可能支持对话。按站点文档核对 Base URL 路径和 API 协议，再手动填写 ID。详见[模型与映射](models.zh-CN.md)。

## 无法启用线路，或请求失败

- **凭据冲突**：检查 `--api-key`、`auth.json` 凭据和原生渠道的请求头。不要把已有密钥转发到新主机。修改前先了解[安全与优先级](configuration.zh-CN.md)。
- **网络不通**：先检查主机、端口和 TLS 证书，再测鉴权。**网络通但鉴权失败**：核对 Key、必要请求头和模型权限。使用 `$NAME` 时，确认启动 Pi 的环境中已设置该变量。需要凭据的诊断会跳过变量引用。
- **能列出模型但不能对话**：检查映射后的 ID、协议和权限。列表成功不代表对话成功。只有接受可能产生的费用后，才确认[真实模型测试](diagnostics.zh-CN.md)。

## 迁移跳过了渠道，或想撤销迁移

在 `models.json` 中保留跳过的渠道。先看预览中的原因，不要直接删除冲突配置。若已移除原生条目，请先用自己的备份恢复。`/relay undo` 替换的是整份线路配置，不会恢复原生文件。详见[迁移与恢复](migration.zh-CN.md)。
