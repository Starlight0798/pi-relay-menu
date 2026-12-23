# pi-relay-menu

一个跨平台的 Pi extension，用于通过交互菜单切换多个 API 中转站。

## 特性

- `Ctrl+Shift+R` 打开中转站选择菜单；无需记忆 relay ID。
- `/relay` 切换，`/relay add` 添加，`/relay edit` 编辑，`/relay remove` 删除。
- `/relay map` 选择站点和 Pi 模型，单独配置该站使用的模型 ID。
- `/relay advanced` 单独配置本站 `User-Agent`、其他 `headers` 和 `compat`。
- URL 和 API Key 明文保存在 `relay-profiles.json`，符合个人本地使用的简单配置需求。
- 复用 Pi 内置及 `models.json` 的模型列表和默认设置，不写入 `models.json` 或 `auth.json`。
- 只使用 Node.js 标准库和 Pi Extension API；macOS、Windows、Linux 共用同一份代码。
- 配置写入采用临时文件 + rename，避免中途写坏 JSON。

## 安装

在 Pi 中执行：

```text
/package install https://github.com/Starlight0798/pi-relay-menu
```

也可以手动安装：

```bash
mkdir -p ~/.pi/agent/extensions/pi-relay-menu
curl -fsSL https://raw.githubusercontent.com/Starlight0798/pi-relay-menu/main/index.ts \
  -o ~/.pi/agent/extensions/pi-relay-menu/index.ts
```

然后在 Pi 中执行 `/reload`，或重新启动 Pi。

Windows 的配置目录默认也是：

```text
%USERPROFILE%/.pi/agent/relay-profiles.json
```

如果使用 `pi --agent-dir` 或 `PI_CODING_AGENT_DIR`，配置文件会跟随该 agent directory。

## 使用

首次添加中转站：

```text
/relay add
```

按提示填写：

1. Provider 名称，例如 `openai`；
2. 菜单显示名称；
3. Base URL；
4. API Key；
5. 可选 API 类型。

切换：

```text
Ctrl+Shift+R
```

或者：

```text
/relay
/relay openai
```

## 同一个模型在不同站点叫法不同

例如 Pi 选 `openai/gpt-4o`，公益站要求 `vendor/gpt-4o`，付费站接受 `gpt-4o`（仅作示例）。

1. 运行 `/relay map`，选择公益站，再选择 `gpt-4o`。
2. 粘贴该站实际要求的 `vendor/gpt-4o` 并回车。无需填写 Key，也不会访问站点的 `/models`。
3. 用 `/relay` 切站。Pi 模型仍是 `openai/gpt-4o`，发给公益站的是 `vendor/gpt-4o`，付费站仍用原 ID。

当前站的修改从下次请求起生效；配置其他站不会切站。再次运行 `/relay map` 可修改映射，留空回车并确认可删除，Esc 取消。手动改 JSON 后请 `/reload`。

`modelMap` 的键是 Pi 模型 ID（不额外加 provider 前缀），值是本站要求的完整 ID，大小写精确匹配。旧配置无需迁移。仅改写经过 Pi `before_provider_request` 且顶层 `model` 等于所选 ID 的请求，不处理 URL 路径中的模型名。映射不会转换协议、校验模型可用性或修改能力、价格等元数据，请只映射到同一模型的等价 ID。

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
- 同名字段覆盖 provider 默认值，未填写的字段继承。`chatTemplateKwargs`、`chatTemplateArgs`、`openRouterRouting` 和 `vercelGatewayRouting` 再按子键合并一层。Pi 的显式模型级 `modelOverrides` 仍有更高优先级。请求头建议与公共配置使用相同大小写。
- 只有配置 `compat` 或 `api` 的站才会基于会话启动或切换时的模型列表生成副本。`compat` 和 `api` 作用于该 provider 的所有普通聊天模型，不作用于图片、分类或虚拟模型。动态增加模型后请 `/reload`。不建议让多个插件同时注册同名 provider。
- `api` 留空沿用各模型原有协议。指定后会实际覆盖聊天模型协议，旧版仅填写此字段可能未生效，升级时请检查。`compat` 只对所用协议支持的字段有效，不转换协议或自动推断模型能力。
- 本站请求头不支持 `!命令`；Pi 仍会解析 `$变量`。不要把只应发给某个站的私密请求头放在公共 provider 里。请求头与 Key 一样以明文保存。

## 配置文件示例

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

## 安全提醒

使用同名 provider 时，先检查是否已有 `--api-key` 或 `auth.json` 凭据。高优先级凭据可能取代站点 Key 并发往该站，切勿把不可信站点配置为中转站。

这个项目按“简单优先”设计，API Key 会以明文保存在本地 JSON 中。请务必：

- 不要把 `relay-profiles.json` 提交到 Git；
- 不要公开分享该文件；
- 更换或泄露后及时吊销旧 Key；
- 只从你信任的来源安装 extension，因为 Pi extension 具备完整进程权限。

插件不会把 API Key 输出到通知、状态栏或日志中。
