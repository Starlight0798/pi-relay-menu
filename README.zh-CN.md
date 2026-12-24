# pi-relay-menu

简体中文 | [English](README.md)

在 [Pi](https://pi.dev/) 里输入 **`/relay`** 就能切换 API 线路，不用重新选模型。你可以沿用 Pi 的模型、补充自定义模型，或只用自家网关的模型目录。无需本地代理或常驻服务。

![Pi 线路切换菜单](https://raw.githubusercontent.com/Starlight0798/pi-relay-menu/main/assets/preview.zh-CN.png)

## 安装或升级

```sh
pi install npm:pi-relay-menu
```

回到已打开的 Pi，运行 `/reload`。界面默认使用简体中文，可通过 **`/relay language`** 切换到 English。升级时在终端运行 `pi update npm:pi-relay-menu`，再回到 Pi 执行 `/reload`。

## 快速开始 · v0.7.0

1. 运行 **`/relay add`**。想沿用 Pi 的模型，就选已有渠道（Provider，如 `openai`）；也可以自建渠道，添加第一个模型。跟随终端向导填写线路名、Base URL、Key 并选择 API 协议。输入的 Key 会被遮挡。
2. 核对目标地址，选择**保存并切换**或**仅保存**。用 `/model` 选择聊天模型，状态栏会显示该模型所属渠道的当前线路。
3. 打开 **`/relay`**，输入名称、域名或备注筛选，按 **Enter** 切换。想编辑而不切换？按 **Ctrl+E** 即可管理选中线路，无需清空筛选。

**聊到一半想换备用站？** 假设线路名是「备用」，可输入 `/relay use 备用`，或指定渠道 `/relay use openai 备用`。名称需精确匹配。用 `/relay last` 切回上一条线路，或选「使用 Pi 原生配置」撤销该渠道的覆盖，无需停用线路。

**网关的模型名和 Pi 不一样？** 在 `/relay manage` 中选一条线路，按需获取远程模型列表。从列表中添加模型、为已有模型映射本站 ID，或发起测试。也可以用 `/relay map` 离线填写映射。

## 已有 `models.json`？

先单独备份，再运行 **`/relay migrate`**。核对目标站点和跳过项后确认，扩展会备份原有线路配置，将兼容渠道保存为 v2 并在本会话启用。不会修改 `models.json` 或 `auth.json`。[如何独立验证、撤销迁移或导出到原生 Pi](docs/migration.zh-CN.md)。

**兼容性承诺**：我们会继续支持 v1 和 v2 的 `relay-profiles.json`，无需手动改写。使用 v2 功能触发配置升级时，会保留 v1 原有的模型目录行为。

## 首次请求前

- 只使用可信的 HTTPS 站点。遮挡输入不等于加密存储：直接填写的 Key 和请求头会以明文保存在配置、备份和未脱敏导出中，请勿公开。v2 可用 `$RELAY_KEY` 引用 Pi 运行环境中的变量。
- 先用 `/relay check` 离线检查。换站前核对共享请求头。`--api-key` 或 `auth.json` 中的 Pi 凭据可能导致线路无法启用。获取模型列表可能发送凭据，真实模型测试可能收费。
- 切换会更新当前会话和磁盘上的选择。其他已打开的会话仍沿用各自的线路，可在 `/relay` 中选「核对已保存的选择」对比并同步，或执行 `/reload`。

## 使用指南

- [菜单、快捷键与命令](docs/usage.zh-CN.md) · [安装方式、配置与安全](docs/configuration.zh-CN.md)
- [模型、别名与目录模式](docs/models.zh-CN.md) · [迁移、导出与备份](docs/migration.zh-CN.md)
- [线路诊断](docs/diagnostics.zh-CN.md) · [常见问题](docs/troubleshooting.zh-CN.md)
