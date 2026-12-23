# pi-relay-menu

简体中文 | [English](README.md)

在 [Pi](https://pi.dev/) 里输入 **`/relay`** 切换 API 线路，保留 Provider 名称。可以沿用 Pi 的模型、补充自定义模型，或只用自己的模型目录。无需本地代理或常驻服务。

**v0.6.0**：已有 `models.json`？只需一次确认即可[迁移并启用兼容的渠道](#从-pi-的-modelsjson-迁移)。不想继续用扩展时，可以[导出配置并回到原生 Pi](#回到原生-pi)。

![Pi 线路切换菜单，选中备用线路](https://raw.githubusercontent.com/Starlight0798/pi-relay-menu/main/assets/preview.png)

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

To switch to English, run **`/relay language`** and select **English**. See the [English guide](README.md).

## 快速开始

还没有线路时，`/relay` 会打开欢迎页。检测到 Pi 的 `models.json` 时，首项是「一键迁移并启用 models.json」。另有普通导入选项，只追加、不切换。也可手动添加线路、查看快速帮助或切换语言。

1. `/relay` → **添加线路**。输入 Pi 已有的 Provider（如 `openai`）、线路名称、Base URL、API Key（可填明文，填 `$NAME` 时保存会升级到 v2），可选填 API 协议。确认是否立即使用。创建全新 Provider 时先选「仅保存，不切换」，再按下方说明配置模型。
2. `/relay` → 选择一条线路即可切换。列表优先显示本会话当前线路、收藏，其余默认按最近使用排序。可按名称、域名、备注模糊搜索；切换列表不显示已停用线路。
3. `/model` 换模型时状态栏跟随当前 Provider，显示线路及已配置的模型别名；没有匹配的覆盖时不显示。可在插件设置关闭。

## 从 Pi 的 `models.json` 迁移

1. 单独备份 `models.json`。**`/relay migrate`** 读取 Pi 配置目录中的完整原生文件。迁移会用独立的 Pi 模型目录逐个验证能否构建渠道模型列表，**不在验证目录中加载源文件，也不联网拉取模型**。这一步不验证凭据或站点可用性。
2. 核对渠道、站点来源、模型及覆盖项数量、跳过原因和可能出现的 HTTP 风险提示。**只需一次确认**，扩展就会备份原有 Relay 配置，保存为 v2，并在本会话中为每个通过检查的渠道启用一条当前线路。取消或没有兼容项时不迁移。不改写 `models.json` 或 `auth.json`。
3. 先用 `/relay inspect`、`/relay check` 和 `/model` 检查。**独立验证**：当前会话可能仍在使用原生配置。关闭 Pi，确认已备份后，从实际使用的 `models.json` 中暂时**只删除已迁移的渠道**，保留跳过项；仅当全部迁移成功时才移走整份文件。保持扩展启用，重启 Pi，再次核对站点、模型和覆盖项，在可信站点试用所需功能。真实请求可能收费。如有缺失，放回原文件并重启。

迁移采用 `merge` 模式，渠道凭据、请求头和 `authHeader` 保存在对应线路中，同时迁移支持的模型定义、覆盖项、协议和兼容性设置。无法安全迁移时**整组跳过**并说明原因。重复运行会跳过相同配置；与本地同名渠道冲突时不覆盖、不合并。其他原因包括字段重复、不支持的配置、OAuth 或 `!命令`、缺少 Key 或有效 URL、模型单独使用不同 URL、渠道与模型请求头冲突、缺少模型或无法确定协议、高优先级凭据、其他扩展已注册同名渠道等。

预览不显示 URL 路径、Key 和请求头值。确认前请在源文件中核实实际目标，尤其注意 HTTP 会明文传输凭据和请求内容。应用或保存失败时扩展会尝试回滚；重试前请检查当前注册状态和备份，不要在失败时删除原生条目。

**撤销**：先放回原 `models.json`，切离恢复后将消失的模型。`/relay undo` 会提示恢复仍保留的最新 `*-migration.json`。确认后恢复迁移前的**整份 Relay 配置**，包括线路选择和偏好设置，覆盖之后的修改。恢复有变更时会先备份当前状态。也可用 `/relay backup` 自行选择快照。两者都不会恢复原生文件。

## 回到原生 Pi

1. 运行 **`/relay export`**，选择所有渠道已保存的当前线路（无当前线路的跳过），或手动选择，每个渠道最多一条。换选前先取消原选择。**手选的停用线路在使用导出文件时会启用。**
2. 输入独立的新文件路径，例如私有工作目录中的 `models.export.json`。核对数量和警告，确认后会先在本地备份完整的 Relay 配置（`*-export.json`）。文件可能含**明文凭据**。原生导出不覆盖已有文件，也拒绝写入 Pi 配置目录中的 `models.json`、`auth.json`、`settings.json`、`relay-profiles.json` 和 `relay-diagnostics.json`，即使文件尚不存在。不会自动安装或切换线路。
3. 备份 `models.json` 和 `relay-profiles.json`。核对导出的 `providers`，手动合并到 Pi 的 `models.json`，保留无关条目并处理同名冲突。原先没有该文件时，可将审核过的副本保存为 `models.json`。使用前检查 URL、凭据、请求头及环境变量。
4. 停用扩展，或按安装来源执行 `pi remove npm:pi-relay-menu` 或 `pi remove https://github.com/Starlight0798/pi-relay-menu`。**不加载扩展**重启 Pi，验证模型和实际请求。验证通过前保留备份。若需回退，恢复原生文件（或移走新增的文件），必要时恢复线路配置，再启用或重装扩展并重启。

**原生导出不是备份**：只写入静态渠道设置、生效的自定义模型定义和各类覆盖项，不复制解析后的模型目录。不含切换功能、历史、收藏、备注、偏好、`modelMap`、`rank`、`label` 和 `inherit` 下未启用的定义。Pi 按类型和 ID 合并，无法保留 `replace` 隐藏内置模型的效果。渠道 `api` 不会改变继承模型的协议。继承的模型、缺省协议及覆盖目标取决于目标 Pi 的目录。请手动核对别名和协议。

## 终端菜单操作

首页列出当前渠道（Provider，如 `openai`）的启用线路。有回切记录时，按 **Tab** 跳到「切回」再按 **Enter**，或直接运行 **`/relay last`**。例如从 A 切到 B 后，连续回切会依次使用 A、B。各渠道独立记录，重启后保留；不会根据旧版排序猜测上一条。删除或停用相关线路会清除记录。若其他会话改变了选择或目标配置，请先手动选线。

其他入口：

- **查看其他渠道的线路**：先选渠道，再选线路。只浏览不改变任何配置，也不会切换对话模型。
- **添加线路**：默认填入当前浏览的渠道，也可手动输入新渠道名。
- **管理线路与设置**：编辑单条线路、按站点批量修改、测试线路、检查配置、配置渠道默认值和模型、导入或导出、备份或恢复、调整菜单和状态栏。这里可管理所有渠道，不限于首页当前显示的渠道。

### 常用按键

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
| 配置渠道 | `/relay provider` | 编辑公共默认值或整个自定义模型数组 |
| 管理模型 | `/relay models` | 选择目录模式、管理定义、编辑或重置各类模型覆盖项 |
| 查看生效配置 | `/relay inspect` | 不切换线路即可预览线路、模型、字段来源及映射；隐藏 URL、Key 和请求头值 |
| 从 Pi 迁移 | `/relay migrate` | 预览并启用兼容的原生渠道 |
| 撤销迁移 | `/relay undo` | 恢复保留的最新迁移前 Relay 快照 |
| 导出到 Pi | `/relay export` | 另存为 Pi 原生 `models.json` 格式 |
| 查看其他渠道的线路 | `/relay overview` | 快捷命令列出全部渠道，含当前渠道 |
| 按站点批量修改 | `/relay sites` | 跨渠道多选、批量切换、更新 Key、改地址、备注、收藏、启停、删除与诊断 |
| 测试线路 | `/relay test` | 单条、多选或全部启用线路，默认不发请求 |
| 检查配置 | `/relay check` | 只读、离线，包含停用线路 |
| 导入或导出配置 | `/relay transfer` | 文件或粘贴导入，完整、局部、脱敏导出 |
| 备份或恢复配置 | `/relay backup` | 手动备份、查看并恢复快照 |
| 调整菜单和状态栏 | `/relay settings` | 状态栏、排序、诊断超时（1–60 秒） |
| 界面语言 / Language | `/relay language` | 简体中文（默认）或 English |

**批量操作：** 按协议、主机、端口分组，保留各自的路径和 Key；只有主动选择批量更新 Key 才统一替换。一个 Provider 同时只选一条线路。停用或删除当前线路会撤销对应覆盖、恢复原 Provider 配置，不会自动挑选其他站点。切换与修改只改变当前会话和磁盘配置，其他已打开会话保持原选择，需自行切站或 `/reload`。

## 诊断与线路配置传输

- **首页状态**只展示最近 15 分钟内手动测试的结果，不后台探测。「网络 23ms」表示连通，「模型列表 86ms」表示列表接口成功，只有「模型请求」表示测试过所选模型，不保证其他模型可用。较新的失败会显示原因，网络连通不会覆盖模型请求失败。过期或换 Key、地址、请求头后显示「未测试」。
- **管理线路与设置 → 检查配置**：按渠道区分完全重复与同址不同配置，检查 HTTP、凭据优先级、多个来源映射到同一目标、与自定义模型目录不符的映射等。提示不等于错误，例如没有显式映射的模型可直接使用原 ID。不会发送请求、改写文件或自动修复。无效 URL 阻止加载时，按报错中的渠道和线路序号检查文件。
- 网络测试直连目标，检查 DNS、TCP 和 HTTPS 的 TLS，不发送 Key。手动模型列表检查需要确认发送 Key；不支持列表接口不代表模型不可用。真实模型测试再次确认费用后才会发送独立的 `Hi`，不附带会话。批量时按选中线路逐条请求，不跟随重定向，不自动重试或故障转移。
- 诊断支持 `openai-completions`、`openai-responses`、`anthropic-messages`、`google-generative-ai`。按线路使用明文 Key、自定义头及协议，不模拟 Pi 全部继承配置、OAuth、第三方插件或流式响应。延迟不是生成速度。最近结果存入独立的 `relay-diagnostics.json`，有效期 15 分钟。
- 与 `/relay migrate` 不同，**`/relay transfer`** 从文件或粘贴内容导入，预览确认后只追加，不切换线路或导入全局设置。凭据和请求头需为字面值，不用于转移环境变量引用。
- 导入 Relay 配置时，新渠道会带入公共设置；已有渠道的共享字段（包括目录模式、模型或覆盖项）不一致时整组跳过。重复项跳过，同名或同 ID 的线路可逐条另存。Pi `models.json` 和重复的 `"openai": {...},` 片段只导入可转换的线路设置，不迁移模型、覆盖表或 `authHeader`。缺少 URL 时需核实建议地址是否已被覆盖。
- 文件路径相对 Pi 当前工作目录或使用绝对路径。完整和局部导出可包含明文 Key，不覆盖已有文件。脱敏导出仅留 Provider、名称及站点来源，分享前仍需检查名称，不能用于恢复。
- 批量操作、停用/删除、导入和恢复等变更前自动备份，在 `relay-profiles.json.backups/` 保留最近 10 份。恢复会替换设置与线路选择，区别于合并导入。并发写使用目录锁、三方合并和原子替换；冲突请重新打开菜单。异常退出后如提示锁超时，确认没有写入进程后再清理残留的 `relay-profiles.json.lock` 空目录。配置损坏无法打开菜单时，先移走损坏文件再从备份恢复。

## 一个文件管理 Provider

沿用内置模型时可不填 `models`。新建渠道时，先用 `/relay add` 仅保存线路，不切换。在 `/relay provider` 设置聊天协议 `defaults.api`，再用 `/relay models` 添加模型。通过 `/relay overview` 选线路，再用 `/model` 选聊天模型。只有已选中线路的渠道才会注册。删除最后一条线路仍保留公共定义。删除正在使用的模型前请先切换模型。

### 模型目录模式

`modelMode` 对该渠道所有线路生效。未指定模式且没有 `models` 时为 `inherit`；有非空 `models` 数组时，**v1（含未写 `version`）默认为 `replace`，v2 默认为 `merge`**。空配置从 v1 开始。通过 `/relay models` 保存或执行迁移会升级到 v2，并显式保留旧目录的替换行为。手动升级前，请先为需要保留该行为的渠道设置 `modelMode: "replace"`。

| 模式 | 效果 |
|---|---|
| `inherit` | 使用 Pi 目录，已保存的自定义模型不生效，覆盖项仍可生效。在此模式下用 `/relay models` 添加模型会切到 `merge`。 |
| `merge` | 保留 Pi 的其他模型。**类型和 ID** 都相同的自定义条目会替换整条定义，不是只修改填写的字段。 |
| `replace` | 三类模型都只使用非空 `models` 列表，必须列出全部所需模型。 |

用 `/relay models` 逐条编辑定义或覆盖项。覆盖项只改指定字段，不能新建模型或更改 ID、类型、协议；找不到目标时不生效。重置覆盖和删除定义是两个独立操作。`/relay provider` 则编辑整个数组或默认值对象。手写 JSON 时，没有自定义模型就省略 `models`，不要写 `[]`。

### v2 高级示例

以下完整 `relay-profiles.json` 假设同一站点支持三种协议。请换成真实模型 ID 和可信 URL，并在 Pi 的运行环境中设置 `RELAY_KEY`。

```json
{
  "version": 2,
  "providers": {
    "my-gateway": {
      "modelMode": "merge",
      "defaults": { "api": "openai-completions", "compat": { "supportsStore": false } },
      "models": [
        { "id": "flash", "reasoning": true, "input": ["text", "image"],
          "contextWindow": 128000, "maxTokens": 16384,
          "thinkingLevelMap": { "high": "high" }, "headers": { "X-Client": "pi" } },
        { "type": "image", "id": "paint", "api": "openrouter-images", "output": ["image"] },
        { "type": "classifier", "id": "judge", "api": "openai-decisions", "contextWindow": 4096 }
      ],
      "modelOverrides": { "flash": { "maxTokens": 8192, "cost": { "output": 2 } } },
      "imageModelOverrides": { "paint": { "input": ["text", "image"] } },
      "classifierModelOverrides": { "judge": { "contextWindow": 8192 } },
      "current": "primary",
      "relays": [
        { "id": "primary", "name": "Primary", "baseUrl": "https://relay.example.com/v1",
          "apiKey": "$RELAY_KEY", "modelMap": { "flash": "vendor/flash" } }
      ]
    }
  }
}
```

如需精细调整，在 `/relay models` 选中模型，编辑覆盖项时只输入对象本身。例如：

| 目标 | 覆盖项示例 |
|---|---|
| `modelOverrides.flash` | `{"promptCache":{"short":30},"samplingParams":{"top_p":0.9},"samplingParamsByThinkingLevel":{"high":{"temperature":0.4}}}` |
| `imageModelOverrides.paint` | `{"inputLimits":{"images":{"maxPerRequest":3,"resize":{"maxWidth":1024}}}}` |
| `classifierModelOverrides.judge` | `{"input":["text","image"],"compat":{"imageInput":"assets","sendImageOptInHeader":true}}` |

保存会替换原来的覆盖对象，而非追加。请保留仍需使用的字段，并确认协议适配器和站点支持这些选项。

- **聊天**（默认类型）输入必须含文本；允许 `image` 输入不等于可以生成图片。默认名称为 ID，仅文本输入，关闭推理，上下文 128000，最大输出 16384，估算价格为零。完整 `cost` 需含 `input`、`output`、`cacheRead`、`cacheWrite`；覆盖时可单改一项。
- **图片**输出必须包含 `image`（默认值），定义不接受 `compat`。**分类**定义必须有正整数 `contextWindow`，`compat` 仅支持 `imageInput` 和 `sendImageOptInHeader`。
- 建议显式指定模型协议。`replace` 中每条定义都需协议（聊天可用 `defaults.api`）。`merge` 可从匹配模型或可用聊天协议推断，无法确定时可能注册失败。模型共用线路 URL 和 Key。合成目录不纳入虚拟模型（`pi-virtual`）。配置模型不会安装协议适配器、添加 Pi 工具或保证站点支持。图片和分类要用实际调用它们的功能验证，不能只看 `/model` 或聊天诊断。
- **换电脑**：安全复制可信的完整 `relay-profiles.json`，保留设置和线路选择。引用的环境变量需另行设置。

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
- 请求头和适用的 `compat` 字段优先级：线路 > 分类型覆盖项 > 自定义模型 > 渠道默认值 > Pi 基础值。请求头按名称忽略大小写合并。`chatTemplateKwargs`、`chatTemplateArgs`、`openRouterRouting` 和 `vercelGatewayRouting` 再按子键合并一层。`/relay inspect` 可预览来源，并非实际请求记录。
- 线路 `api` 覆盖聊天协议，不覆盖图片或分类协议。留空时使用自定义模型协议、渠道默认值或继承的聊天协议。只对协议支持的字段生效。避免让多个扩展注册同名渠道。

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

## 安全提醒

**既要信任文件，也要信任目标站点。** Pi 可能优先使用运行时（`--api-key`）或已存储（`auth.json`）的凭据。检测到这些来源时，扩展会阻止启用，并在会话启动时撤销受影响的线路注册。原生请求头可能随渠道发往其他站点；原生条目仍提供请求头时，扩展可能阻止切换 URL。请先备份、移除已迁移的原生条目并重启。不要把站点专属凭据放在共享默认值、模型定义或覆盖项中。

**环境变量引用**：v2 的 API Key 和请求头（含模型请求头）可用 `$NAME` 和 `${NAME}`。由 Pi 在请求时解析；迁移和原生导出保留引用原文，不写入解析值。用 `$$` 表示字面量 `$`。扩展拒绝以 `!命令` 开头的凭据和请求头，不执行命令。Pi 本身可执行原生文件里的命令，切勿安装不可信的 JSON。通过 `/relay backup` 恢复引用凭据仅限可信的本地 v2 备份，请同时保护备份目录。

**直接填写的 Key 和请求头均为明文。** 手动诊断不展开变量，也不使用 Pi 会话凭据。Key 或诊断所用请求头含 `$` 时会跳过需要凭据的探测，请用 Pi 的实际请求验证身份认证。

- 不要把 `relay-profiles.json` 提交到 Git；
- 不要公开分享该文件；
- 更换或泄露后及时吊销旧 Key；
- 只从你信任的来源安装 extension，因为 Pi extension 具备完整进程权限。

插件不主动记录 Key。新 Key 输入、粘贴、编辑 headers 时内容在终端可见；不要将凭据放在名称、备注或 URL 里。只使用可信的 HTTP(S) 地址，不支持 URL 凭据、查询参数和片段。优先使用 HTTPS。备份和未脱敏导出与主文件同样敏感，Unix 新文件权限为 `0600`，Windows 请检查目录 ACL。

## 开发验证

使用支持 TypeScript 类型剥离的 Node.js（建议 24+），运行 `npm ci`、`npm run check`、`npm test`。测试使用临时目录和回环服务，不需要真实 API Key。
