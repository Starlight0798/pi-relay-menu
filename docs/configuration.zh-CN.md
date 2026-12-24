# 配置与安全

[pi-relay-menu](../README.zh-CN.md) · [English](configuration.md)

## 安装或升级

在终端通过 npm 安装：

```sh
pi install npm:pi-relay-menu
```

在已打开的 Pi 中运行 `/reload`，再输入 `/relay` 添加第一条线路。以后在终端运行 `pi update npm:pi-relay-menu` 升级，再回到 Pi 执行 `/reload`。

**也可通过 GitHub 安装**：`pi install https://github.com/Starlight0798/pi-relay-menu`。已通过 GitHub 安装的用户可继续使用 `pi update https://github.com/Starlight0798/pi-relay-menu` 升级。如需改用 npm，请先运行 `pi remove https://github.com/Starlight0798/pi-relay-menu`。如果以前手动复制过 v0.2.0 之前的单文件 `index.ts`，也请先移除旧副本。不要同时加载两份扩展。

macOS、Linux 默认使用 `~/.pi/agent/relay-profiles.json`，Windows 使用 `%USERPROFILE%\.pi\agent\relay-profiles.json`。可使用 `PI_CODING_AGENT_DIR` 指定 Pi 配置目录。原有 v1 配置无需迁移。插件不修改 `models.json` 或 `auth.json`。

## 界面语言 / Language

默认使用简体中文，不跟随操作系统。输入 **`/relay language`**，或进入 `/relay` → **管理线路与设置** → **界面语言 / Language**，选择「简体中文」或「English」。也可从 `/relay settings` 进入。Esc 取消，不修改配置。

切换后菜单立即生效，选择保存在 `relay-profiles.json` 的 `settings.language`（`zh-CN` 或 `en`）。旧配置无需迁移，未设置时不写入默认值。命令描述、快捷键帮助和其他已打开的会话可通过 `/reload` 刷新。插件不翻译线路名、备注、模型 ID、协议、配置字段及外部服务返回的原文。

To switch to English, run **`/relay language`** and select **English**. See the [English guide](../README.md).

## v1 简单示例

```json
{
  "version": 1,
  "providers": {
    "openai": {
      "current": "paid-relay",
      "relays": [
        {
          "id": "free-relay",
          "name": "公益站",
          "baseUrl": "https://free.example.com/v1",
          "apiKey": "sk-example-free",
          "api": "openai-completions",
          "headers": { "User-Agent": "my-client/1.0" },
          "compat": { "supportsStore": false, "maxTokensField": "max_tokens" },
          "modelMap": { "gpt-4o": "vendor/gpt-4o" }
        },
        {
          "id": "paid-relay",
          "name": "付费站",
          "baseUrl": "https://paid.example.com/v1",
          "apiKey": "sk-example-paid"
        }
      ]
    }
  }
}
```

`id` 由插件自动生成，只在配置文件内部使用。日常操作只需要选择 `name`。

## 按站点配置请求头和兼容性

普通站只需填 URL 和 Key。特殊站运行 `/relay advanced`，选择站点，再选一项编辑，确认后保存。编辑器只展示本站覆盖项，不会把公共默认值复制进配置文件。

| 选项 | 填写内容 | 恢复继承 |
|---|---|---|
| `User-Agent` | 一行纯文本，如 `my-client/1.0`，无需加引号 | 清空，只移除本站的 UA |
| `headers` | JSON 对象，例如 `{"X-Client": "pi", "User-Agent": "my-client/1.0"}` | 删掉相应键，或填 `{}` 清除本站全部请求头覆盖 |
| `compat` | JSON 对象，见下例 | 删掉相应键，或填 `{}` 清除本站全部兼容性覆盖 |

例如某个 OpenAI Chat Completions 站点需要 DeepSeek 格式，在 `compat` 编辑器里只粘贴以下对象（外面不加 `"compat":`）：

```json
{
  "sendSessionAffinityHeaders": true,
  "supportsStore": false,
  "maxTokensField": "max_tokens",
  "requiresReasoningContentOnAssistantMessages": true,
  "thinkingFormat": "deepseek",
  "supportsStrictMode": true,
  "supportsMidConvoSystemMessages": true
}
```

- 当前站确认后从下一次请求生效；编辑其他站不会切站。切换时从原 provider 重新计算，不沿用上一站的覆盖。手改配置后执行 `/reload`。
- 请求头和适用的 `compat` 字段优先级：线路 > 分类型覆盖项 > 自定义模型 > 渠道默认值 > Pi 基础值。请求头按名称忽略大小写合并。`chatTemplateKwargs`、`chatTemplateArgs`、`openRouterRouting` 和 `vercelGatewayRouting` 再按子键合并一层。`/relay inspect` 可预览来源，并非实际请求记录。
- 线路 `api` 覆盖聊天协议，不覆盖图片或分类协议。留空时使用自定义模型协议、渠道默认值或继承的聊天协议。只对协议支持的字段生效。避免让多个扩展注册同名渠道。

## 安全提醒

**既要信任文件，也要信任目标站点。** Pi 可能优先使用运行时（`--api-key`）或已存储（`auth.json`）的凭据。检测到这些来源时，扩展会阻止启用，并在会话启动时撤销受影响的线路注册。原生请求头可能随渠道发往其他站点；原生条目仍提供请求头时，扩展可能阻止切换 URL。请先备份、移除已迁移的原生条目并重启。不要把站点专属凭据放在共享默认值、模型定义或覆盖项中。

**环境变量引用**：v2 的 API Key 和请求头（含模型请求头）可用 `$NAME` 和 `${NAME}`。由 Pi 在请求时解析；迁移和原生导出保留引用原文，不写入解析值。用 `$$` 表示字面量 `$`。扩展拒绝以 `!命令` 开头的凭据和请求头，不执行命令。Pi 本身可执行原生文件里的命令，切勿安装不可信的 JSON。通过 `/relay backup` 恢复引用凭据仅限可信的本地 v2 备份，请同时保护备份目录。

**直接填写的 Key 和请求头均为明文。** 手动诊断不展开变量，也不使用 Pi 会话凭据。Key 或诊断所用请求头含 `$` 时会跳过需要凭据的探测，请用 Pi 的实际请求验证身份认证。

- 不要把 `relay-profiles.json` 提交到 Git；
- 不要公开分享该文件；
- 更换或泄露后及时吊销旧 Key；
- 只从你信任的来源安装 extension，因为 Pi extension 具备完整进程权限。

插件不主动记录 Key。终端添加向导会遮挡输入的 Key，但不会加密存储。RPC 输入框、粘贴内容和请求头编辑器可能显示明文；不要将凭据放在名称、备注或 URL 里。只使用可信的 HTTP(S) 地址，不支持 URL 凭据、查询参数和片段。优先使用 HTTPS。备份和未脱敏导出与主文件同样敏感，Unix 新文件权限为 `0600`，Windows 请检查目录 ACL。

## 开发验证

使用支持 TypeScript 类型剥离的 Node.js（建议 24+），运行 `npm ci`、`npm run check`、`npm test`。测试使用临时目录和回环服务，不需要真实 API Key。
