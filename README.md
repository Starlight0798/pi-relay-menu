# pi-relay-menu

一个跨平台的 Pi extension，用于通过交互菜单切换多个 API 中转站。

## 特性

- `Ctrl+Shift+R` 打开中转站选择菜单；无需记忆 relay ID。
- `/relay` 切换，`/relay add` 添加，`/relay edit` 编辑，`/relay remove` 删除。
- `/relay map` 选择站点和 Pi 模型，单独配置该站使用的模型 ID。
- URL 和 API Key 明文保存在 `relay-profiles.json`，符合个人本地使用的简单配置需求。
- 只动态覆盖 provider 的 `baseUrl`、`apiKey` 和可选的 `api`；不提供 `models`，因此保留 Pi 内置模型列表。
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
