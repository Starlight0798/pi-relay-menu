# pi-relay-menu

简体中文 | [English](README.md)

在 [Pi](https://pi.dev/) 里输入 **`/relay`** 切换 API 线路，保留原有 Provider 名称和内置模型列表。可在菜单中管理线路、诊断连通性，也可以用 `/relay last` 切回上一条线路。无需本地代理或常驻服务。

![Pi 线路切换菜单，选中备用线路](https://raw.githubusercontent.com/Starlight0798/pi-relay-menu/main/assets/preview.png)

## 安装或升级

在终端通过 npm 安装：

```sh
pi install npm:pi-relay-menu
```

在已打开的 Pi 中运行 `/reload`，再输入 `/relay` 添加第一条线路。以后在终端运行 `pi update npm:pi-relay-menu` 升级，再回到 Pi 执行 `/reload`。

**也可通过 GitHub 安装**：`pi install https://github.com/Starlight0798/pi-relay-menu`。已通过 GitHub 安装的用户可继续使用 `pi update https://github.com/Starlight0798/pi-relay-menu` 升级。如需改用 npm，请先运行 `pi remove https://github.com/Starlight0798/pi-relay-menu`。如果以前手动复制过 v0.2.0 之前的单文件 `index.ts`，也请先移除旧副本。不要同时加载两份扩展。

macOS、Linux 默认使用 `~/.pi/agent/relay-profiles.json`，Windows 使用 `%USERPROFILE%\.pi\agent\relay-profiles.json`。可使用 `PI_CODING_AGENT_DIR` 指定 Pi 配置目录。原有 v1 配置无需迁移。插件不修改 `models.json` 或 `auth.json`。

## 界面语言 / Language（v0.4.0）

默认使用简体中文，不跟随操作系统。输入 **`/relay language`**，或进入 `/relay` → **管理线路与设置** → **界面语言 / Language**，选择「简体中文」或「English」。也可从 `/relay settings` 进入。Esc 取消，不修改配置。

切换后菜单立即生效，选择保存在 `relay-profiles.json` 的 `settings.language`（`zh-CN` 或 `en`）。旧配置无需迁移，未设置时不写入默认值。命令描述、快捷键帮助和其他已打开的会话可通过 `/reload` 刷新。插件不翻译线路名、备注、模型 ID、协议、配置字段及外部服务返回的原文。

To switch to English, run **`/relay language`** and select **English**. See the [English guide](README.md).

## 快速开始

还没有线路时，`/relay` 会打开欢迎页。可以添加第一条线路，从 Pi 的 `models.json` 或已有线路配置文件导入，也可以查看快速帮助或切换语言。导入需要预览确认，不会自动切换。有线路后直接进入列表。

1. `/relay` → **添加线路**。输入 Pi 已有的 Provider（如 `openai`）、线路名称、Base URL、明文 Key，可选填 API 协议。确认是否立即使用。创建全新 Provider 时先选「仅保存，不切换」，再按下方说明配置模型。
2. `/relay` → 选择一条线路即可切换。列表优先显示本会话当前线路、收藏，其余默认按最近使用排序。可按名称、域名、备注模糊搜索；已停用线路仅在管理菜单中显示。
3. `/model` 换模型时状态栏跟随当前 Provider，显示线路及已配置的模型别名；没有匹配的覆盖时不显示。可在插件设置关闭。

### 终端菜单操作

首页列出当前渠道（Provider，如 `openai`）的启用线路。有回切记录时，按 **Tab** 跳到「切回」再按 **Enter**，或直接运行 **`/relay last`**。例如从 A 切到 B 后，连续回切会依次使用 A、B。各渠道独立记录，重启后保留；不会根据旧版排序猜测上一条。删除或停用相关线路会清除记录。若其他会话改变了选择或目标配置，请先手动选线。

其他入口：

- **查看其他渠道的线路**：先选渠道，再选线路。只浏览不改变任何配置，也不会切换对话模型。
- **添加线路**：默认填入当前浏览的渠道，也可手动输入新渠道名。
- **管理线路与设置**：编辑单条线路、按站点批量修改、测试线路、检查配置、配置渠道默认值和模型、导入或导出、备份或恢复、调整菜单和状态栏。这里可管理所有渠道，不限于首页当前显示的渠道。

#### 常用按键

- **Enter** 切换并回到对话。想改线路而不是切换？选中线路，在筛选框为空时按 **→**，直接进入该线路的管理页。
- **Tab** 在首页的线路和工具之间跳转。方向键上下移动，**PgUp/PgDn** 翻页，**Home/End** 跳到首尾。长地址自动展开；如果详情放不下，按提示用 Tab 翻看详情。
- **直接输入** 中文、域名或备注即可筛选，支持粘贴。**Esc** 先清空筛选，没有筛选时返回上一层；在入口页再按 Esc 退出。也能选「← 返回上一级」。子命令以各自的首屏为入口。
- 编辑、收藏、设置等操作保存后留在当前页面；Esc 取消当前输入或操作，不撤销已保存的修改。返回时保留父菜单的筛选词和光标位置。新增时明确选择「保存并切换」或「仅保存」，Esc 不保存。
- 样式跟随 Pi 主题。RPC 使用原生选择框，不依赖终端按键。

`Ctrl+Shift+R` 也可以打开菜单，是否可用取决于终端。下列子命令均为可选快捷入口。

| 菜单 | 命令 | 用途 |
|---|---|---|
| 切换 | `/relay openai` | 指定 Provider，不改变当前所选模型 |
| 快速回切 | `/relay last` | 切回当前模型所属渠道的上一条线路 |
| 编辑单条线路 | `/relay manage` | 收藏、备注、复制、启停、编辑、删除，按序号区分重名项 |
| 基本操作 | `/relay add`、`/relay edit`、`/relay remove` | 逐字段编辑；旧 Key 不回显，空白不改 Key，Esc 取消 |
| 模型映射、协议配置 | `/relay map`、`/relay advanced` | 见下文 |
| 配置渠道默认值和模型 | `/relay provider` | 按渠道编辑公共默认值和自定义聊天模型 |
| 查看其他渠道的线路 | `/relay overview` | 快捷命令列出全部渠道，含当前渠道 |
| 按站点批量修改 | `/relay sites` | 跨渠道多选、批量切换、更新 Key、改地址、备注、收藏、启停、删除与诊断 |
| 测试线路 | `/relay test` | 单条、多选或全部启用线路，默认不发请求 |
| 检查配置 | `/relay check` | 只读、离线，包含停用线路 |
| 导入或导出配置 | `/relay transfer` | 文件或粘贴导入，完整、局部、脱敏导出 |
| 备份或恢复配置 | `/relay backup` | 手动备份、查看并恢复快照 |
| 调整菜单和状态栏 | `/relay settings` | 状态栏、排序、诊断超时（1–60 秒） |
| 界面语言 / Language | `/relay language` | 简体中文（默认）或 English |

**批量操作：** 按协议、主机、端口分组，保留各自的路径和 Key；只有主动选择批量更新 Key 才统一替换。一个 Provider 同时只选一条线路。停用或删除当前线路会撤销对应覆盖、恢复原 Provider 配置，不会自动挑选其他站点。切换与修改只改变当前会话和磁盘配置，其他已打开会话保持原选择，需自行切站或 `/reload`。

## 诊断与数据迁移

- **首页状态**只展示最近 15 分钟内手动测试的结果，不后台探测。「网络 23ms」表示连通，「模型列表 86ms」表示列表接口成功，只有「模型请求」表示测试过所选模型，不保证其他模型可用。较新的失败会显示原因，网络连通不会覆盖模型请求失败。过期或换 Key、地址、请求头后显示「未测试」。
- **管理线路与设置 → 检查配置**：按渠道区分完全重复与同址不同配置，检查 HTTP、凭据优先级、多个来源映射到同一目标、与自定义模型目录不符的映射等。提示不等于错误，例如没有显式映射的模型可直接使用原 ID。不会发送请求、改写文件或自动修复。无效 URL 阻止加载时，按报错中的渠道和线路序号检查文件。
- 网络测试直连目标，检查 DNS、TCP 和 HTTPS 的 TLS，不发送 Key。手动模型列表检查需要确认发送 Key；不支持列表接口不代表模型不可用。真实模型测试再次确认费用后才会发送独立的 `Hi`，不附带会话。批量时按选中线路逐条请求，不跟随重定向，不自动重试或故障转移。
- 诊断支持 `openai-completions`、`openai-responses`、`anthropic-messages`、`google-generative-ai`。按线路使用明文 Key、自定义头及协议，不模拟 Pi 全部继承配置、OAuth、第三方插件或流式响应。延迟不是生成速度。最近结果存入独立的 `relay-diagnostics.json`，有效期 15 分钟。
- 导入只追加，不更改当前选择或全局设置。原生配置会为新 Provider 导入公共设置和自定义模型；已有 Provider 的 `defaults` 或 `models` 不一致时整组跳过。重复项跳过，同名或同 ID 可逐条另存。Pi `models.json` 和重复的 `"openai": {...},` 片段只导入可转换的明文线路，不迁移模型定义。缺少 URL 时需核实 Pi 地址是否已被覆盖。命令和变量凭据不转换。确认预览后才写入。
- 文件路径相对 Pi 当前工作目录或使用绝对路径。完整和局部导出可包含明文 Key，不覆盖已有文件。脱敏导出仅留 Provider、名称及站点来源，分享前仍需检查名称，不能用于恢复。
- 批量操作、停用/删除、导入和恢复等变更前自动备份，在 `relay-profiles.json.backups/` 保留最近 10 份。恢复会替换设置与线路选择，区别于合并导入。并发写使用目录锁、三方合并和原子替换；冲突请重新打开菜单。异常退出后如提示锁超时，确认没有写入进程后再清理残留的 `relay-profiles.json.lock` 空目录。配置损坏无法打开菜单时，先移走损坏文件再从备份恢复。

## 一个文件管理 Provider（v0.3.0）

- **已有内置模型**：在 `/relay provider` 选中 Provider → 默认配置，填入公共设置，例如 `{"headers":{"User-Agent":"my-client/1.0"},"compat":{"sendSessionAffinityHeaders":true}}`。不要填写 `models`，这样 Pi 新增的内置模型会继续出现。也可以继续使用 Pi 原有的 `models.json`。
- **全新 Provider**：`/relay add` 填新名称，先保存但不立即使用。用 `/relay provider` 设置默认协议，再选自定义聊天模型、粘贴数组。最后从 `/relay` → 查看其他渠道的线路 选线路，再用 `/model` 选模型。只有已选中线路的 Provider 会被注册。删除最后一条线路不删除公共定义。
- **优先级**：线路 > 自定义模型 > `defaults` > Pi 基础值。公共头按名称忽略大小写合并，勿在公共头存放站点专属凭据。编辑默认值时 `!保留原值` 保留原同名请求头。`{}` 清除默认值，`[]` 清除模型目录。**指定 `models` 会替换该 Provider 整个目录，不是追加**。要移除正在使用的自定义模型，请先切到其他 Provider。

以下为完整配置示例；在菜单编辑时只粘贴 `defaults` 对象或 `models` 数组本身。

```json
{
  "version": 1,
  "providers": {
    "my-chat": {
      "defaults": {
        "api": "openai-completions",
        "headers": { "User-Agent": "my-client/1.0" },
        "compat": { "supportsStore": false, "maxTokensField": "max_tokens" }
      },
      "models": [
        { "id": "flash", "name": "Flash", "reasoning": true, "input": ["text", "image"],
          "contextWindow": 128000, "maxTokens": 16384 }
      ],
      "current": "primary",
      "relays": [
        { "id": "primary", "name": "主站", "baseUrl": "https://relay.example.com/v1",
          "apiKey": "example-key", "modelMap": { "flash": "vendor/flash" } }
      ]
    }
  }
}
```

每个自定义聊天模型需要唯一 `id`，并提供 `api` 或 `defaults.api`。省略时名称使用 ID，默认纯文本、不开启推理、上下文 128000、最大输出 16384、价格按零估算。另支持 `thinkingLevelMap`、`compat`、`cost`（`input`、`output`、`cacheRead`、`cacheWrite`）。不支持用模型条目配置独立地址、密钥或请求头。

**迁移**：旧配置保持兼容。要停用 `models.json`，请先备份两份文件，逐项迁移公共设置、自定义模型和线路，移走旧文件后重启检查。若还依赖 `modelOverrides`、图片生成模型等未支持字段，请保留 `models.json`。新电脑安装扩展后可直接复制完整 `relay-profiles.json`，保留选择和设置；不要用“合并导入”代替整份复制。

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
- 未指定自定义目录时，配置或继承 `compat` 或 `api` 的站会基于会话启动或切换时的模型列表生成副本。`compat` 和 `api` 作用于该 provider 的所有普通聊天模型，不作用于图片、分类或虚拟模型。动态增加模型后请 `/reload`。不建议让多个插件同时注册同名 provider。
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

插件不主动记录 Key。新 Key 输入、粘贴、编辑 headers 时内容在终端可见；不要将凭据放在名称、备注或 URL 里。只使用可信的 HTTP(S) 地址，不支持 URL 凭据、查询参数和片段。优先使用 HTTPS。备份和未脱敏导出与主文件同样敏感，Unix 新文件权限为 `0600`，Windows 请检查目录 ACL。

## 开发验证

使用支持 TypeScript 类型剥离的 Node.js（建议 24+），运行 `npm ci`、`npm run check`、`npm test`。测试使用临时目录和回环服务，不需要真实 API Key。Pi 1.11.0 在 macOS 上验证；Windows、Linux 尚未实机验证。
