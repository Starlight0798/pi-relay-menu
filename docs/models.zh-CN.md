# 模型与别名

[pi-relay-menu](../README.zh-CN.md) · [English](models.md)

## 使用远程模型列表

用 `/relay manage` 选中**一条线路**，再主动获取远程模型列表。也可在筛选后按 **Ctrl+E** 进入该线路。获取列表并非必需；同意发送带凭据的请求前，请核对目标站点。列表只代表站点列出了这些 ID，不代表你的 Key 有权使用。

- **添加**：Pi 目录中没有这个模型时，将它加入渠道目录。核实协议和限制，定义会由同渠道的线路共享。
- **映射**：Pi 已有同一模型，只是本站叫法不同，就为这条线路设置别名。
- **测试**：直接测试站点 ID，不使用同名的本地映射，也不更新首页缓存。需另行确认发送凭据及可能的费用。见[诊断](diagnostics.zh-CN.md)。
- **复制**：只复制 ID，不保存配置，也不发送模型请求。

只读取一次列表响应（最多 2 MiB，显示前 1,000 个去重 ID），不自动翻页。添加聊天模型会使用 v2 格式，保留旧目录的替换语义。映射只修改所选线路，不改模型定义。

站点不提供列表接口时，可按站点文档用 `/relay models` 或 `/relay map` 手动填写 ID。

## 一个文件管理 Provider

沿用内置模型时可不填 `models`。新渠道也可以分步配置：先用 `/relay add` 仅保存线路，不切换。在 `/relay provider` 设置聊天协议 `defaults.api`，再用 `/relay models` 添加模型。通过 `/relay overview` 选线路，再用 `/model` 选聊天模型。只有已选中线路的渠道才会注册。删除最后一条线路仍保留公共定义。删除正在使用的模型前请先切换模型。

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
