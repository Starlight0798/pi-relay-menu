# Models and aliases

[pi-relay-menu](../README.md) · [简体中文](models.zh-CN.md)

## Use a remote model list

Open `/relay manage`, select **one relay**, then request its remote model list. This is optional: review the destination before allowing a request with credentials. You can also open that relay with **Ctrl+E** in a filtered list. A returned ID tells you what the site advertises, not whether your key can use it.

- **Add** an unfamiliar model to the provider catalog. Check its protocol and limits; the definition is shared by the provider’s relays.
- **Map** an existing Pi model if this site just uses another name for it. The alias belongs to this relay only.
- **Test** the remote ID directly, bypassing local aliases and leaving the home cache untouched. Confirm credential use and possible charges separately. See [Diagnostics](diagnostics.md).
- **Copy** only the ID, without saving or making a model request.

Discovery reads one response (up to 2 MiB, first 1,000 distinct IDs) without pagination. Adding a chat model writes v2 while preserving legacy catalog replacement. Mapping only updates the selected relay, not model definitions.

If the site has no list endpoint, enter the documented ID yourself with `/relay models` or `/relay map`.

## Manage a provider in one file

For built-in models, leave `models` unset. If you prefer to configure a new provider in stages, `/relay add` → save without switching, set `defaults.api` for chat in `/relay provider`, then add models in `/relay models`. Select the relay via `/relay overview`, then a chat model via `/model`. Only a provider with a current relay is registered. Removing its last relay keeps shared definitions. Switch away from a model before removing it.

### Catalog modes

`modelMode` applies to all relays for the provider. Without an explicit mode, no `models` means `inherit`; a nonempty `models` array means **`replace` in v1** (also when `version` is omitted) but **`merge` in v2**. A new empty configuration starts at v1. Saving via `/relay models` or migrating upgrades to v2 and makes legacy replacements explicit. If upgrading by hand, set `modelMode: "replace"` where needed before changing `version`.

| Mode | Result |
|---|---|
| `inherit` | Use Pi’s catalog. Saved custom definitions stay inactive; overrides can still apply. Adding a model via `/relay models` switches this mode to `merge`. |
| `merge` | Keep Pi’s other models. A definition with the same **type and ID** replaces the whole definition, not just the fields you supply. |
| `replace` | Use only your nonempty `models` list across all three types. Include every model you need. |

Use `/relay models` to edit one definition or patch at a time. A patch changes only specified fields; it cannot create a model or change its ID, type or API. Missing targets have no effect. Reset a patch separately from deleting a definition. `/relay provider` edits the entire array or defaults object instead. In JSON, omit `models` rather than storing `[]`.

### Advanced v2 example

This complete `relay-profiles.json` illustrates a hypothetical endpoint supporting three protocols. Substitute real IDs and a trusted URL, and set `RELAY_KEY` in Pi’s environment.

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

For finer control, select a model in `/relay models` and enter just the patch object. For example:

| Target | Override example |
|---|---|
| `modelOverrides.flash` | `{"promptCache":{"short":30},"samplingParams":{"top_p":0.9},"samplingParamsByThinkingLevel":{"high":{"temperature":0.4}}}` |
| `imageModelOverrides.paint` | `{"inputLimits":{"images":{"maxPerRequest":3,"resize":{"maxWidth":1024}}}}` |
| `classifierModelOverrides.judge` | `{"input":["text","image"],"compat":{"imageInput":"assets","sendImageOptInHeader":true}}` |

These are alternatives, not additions to the saved patch. Keep any existing fields you still need. Check support in the selected adapter and service.

- **Chat** (default type) requires text input; adding `image` as input does not enable generation. Defaults: name = ID, text input, reasoning off, 128,000 context, 16,384 maximum output and zero estimated cost. A full `cost` needs `input`, `output`, `cacheRead` and `cacheWrite`; a patch may supply individual rates.
- **Image** output must include `image` (the default). Image definitions do not take `compat`. **Classifier** definitions require a positive `contextWindow`; only `imageInput` and `sendImageOptInHeader` are supported for classifier `compat`.
- Use explicit model APIs when possible. `replace` requires an API per definition (chat may use `defaults.api`). `merge` can infer from matching models or available chat protocols, but registration can fail if none applies. Models share the relay URL and key. Virtual models (`pi-virtual`) aren’t part of the composed catalog. Definitions don’t install protocol adapters, add Pi tools or guarantee endpoint support. Test image and classifier features through their actual consumers, not `/model` or a chat probe.
- **Moving computers:** Copy the complete, trusted `relay-profiles.json` securely to retain settings and selections. Recreate referenced environment variables separately.

## Map model IDs by site

Suppose you select `openai/gpt-4o` in Pi. A community relay expects `vendor/gpt-4o`, while a paid relay accepts `gpt-4o`.

1. Run `/relay map`, choose the community relay, then select `gpt-4o`.
2. Paste `vendor/gpt-4o` and press **Enter**. You don’t need to enter a key, and the extension won’t contact the site’s `/models` endpoint.
3. Switch sites with `/relay`. Pi still shows `openai/gpt-4o`. Requests to the community relay use `vendor/gpt-4o`, while requests to the paid relay keep the original ID.

Changes to the active relay take effect on the next request. Editing another relay does not switch to it. Run `/relay map` again to edit a mapping. To remove it, clear the field, press **Enter**, and confirm. **Esc** cancels. Run `/reload` after editing the JSON file by hand.

Each `modelMap` key is a Pi model ID without an added provider prefix. Its value is the full ID the site expects. Matching is case-sensitive. Existing configurations need no migration.

The extension rewrites only requests that pass through Pi’s `before_provider_request` hook and whose top-level `model` field matches the selected ID. It does not rewrite model names in URL paths, convert protocols, check model availability, or change metadata such as capabilities or pricing. Map only equivalent IDs for the same model.
