# pi-relay-menu

English | [简体中文](https://github.com/Starlight0798/pi-relay-menu/blob/main/README.zh-CN.md)

Type **`/relay`** in [Pi](https://pi.dev/) to switch API endpoints under the same provider name. Keep Pi’s models, add your own, or use only your own catalog. No proxy or background service is needed.

**v0.6.0:** Already have `models.json`? [Migrate and activate compatible providers](#migrate-from-pi-modelsjson) with one confirmation. To use Pi without the extension, [export a native configuration](#return-to-native-pi).

![Pi relay menu with three example endpoints and the backup relay highlighted](https://raw.githubusercontent.com/Starlight0798/pi-relay-menu/main/assets/preview.png)

## Install or upgrade

Install from npm in your terminal:

```sh
pi install npm:pi-relay-menu
```

Run `/reload` in an open Pi session, then `/relay language` → **English** to switch from the default Simplified Chinese. Open `/relay` to add your first endpoint. For future updates, run `pi update npm:pi-relay-menu` and `/reload`.

**GitHub alternative:** `pi install https://github.com/Starlight0798/pi-relay-menu`. Existing GitHub users can continue with `pi update https://github.com/Starlight0798/pi-relay-menu`. To switch to npm, first run `pi remove https://github.com/Starlight0798/pi-relay-menu`. If you installed a standalone `index.ts` before v0.2.0, remove that copy too. Load only one copy at a time.

The default configuration file is `~/.pi/agent/relay-profiles.json` on macOS and Linux, or `%USERPROFILE%\.pi\agent\relay-profiles.json` on Windows. Set `PI_CODING_AGENT_DIR` to use a different Pi configuration directory. Existing v1 files need no migration. The extension does not modify `models.json` or `auth.json`.

## Choose your language

The interface defaults to **Simplified Chinese**, regardless of your system language. To switch to English for the first time:

1. Run **`/relay language`**, or open **`/relay` → 管理线路与设置 (Manage relays & settings) → 界面语言 / Language**.
2. Select **English**. To switch back, select **简体中文**.

You can also open the language picker from `/relay settings`. Menus switch languages immediately in the current session. Run `/reload` to refresh command descriptions, and run `/reload` in other open sessions to pick up the change.

Your choice is saved in the same `relay-profiles.json` file. The optional `settings.language` field accepts `"en"` or `"zh-CN"`. Existing commands, configuration, and saved data work unchanged.

## Quick start

With no relays configured, `/relay` opens the welcome screen. If Pi’s `models.json` exists, it offers **Migrate and activate** first. The separate import options only add entries; they don’t switch relays. You can also add a relay manually, read quick help or change languages.

1. Open **`/relay` → Add relay**. Enter an existing Pi provider such as `openai`, a relay name, the base URL, and an API key (a literal, or `$NAME` to upgrade to v2 on save). You can also specify the API protocol. Choose whether to switch to the new relay immediately. For a brand-new provider, save without switching, then [configure its models](#manage-a-provider-in-one-file) first.
2. Run **`/relay`** and select a relay to switch to it. The current session’s active relay appears first, followed by favorites. By default, the rest are sorted by most recent use. Fuzzy search matches names, domains, and notes. The switcher hides disabled relays.
3. When you change models with **`/model`**, the status bar follows the selected provider. It shows the active relay and any configured model alias, or nothing if no override applies. You can turn this display off in settings.

## Migrate from Pi `models.json`

1. Back up `models.json` separately. **`/relay migrate`** reads the complete native file from Pi’s configuration directory. It checks each catalog against an independent Pi registry **that neither loads the source file nor fetches models**. This does not verify credentials or contact the site.
2. Review the providers, origins, model and override counts, skipped entries and any HTTP warning. **One confirmation** backs up the previous Relay configuration, saves v2 and activates one current relay per accepted provider in this session. Cancel or no eligible providers: no migration. Neither `models.json` nor `auth.json` is edited.
3. Check `/relay inspect`, `/relay check` and `/model`. **Verify independently:** the live registry can still contain native settings. With Pi closed, temporarily remove **only migrated provider entries** from the live `models.json` after making a backup (move the file aside only if everything migrated). Keep skipped entries. Restart Pi with Relay enabled, check endpoints, models and overrides again, and try the features you use on trusted sites. Real requests may cost money. Restore the original file and restart if anything is missing.

Migration uses `merge`, keeps credentials, headers and `authHeader` on the relay, and carries over supported model definitions, overrides and API/compatibility settings. It skips **whole providers** and reports why. Matching profiles are skipped on repeat runs; conflicting local providers are never overwritten or combined. Other reasons include duplicate fields, unsupported settings, OAuth or `!command`, missing keys or invalid URLs, differing per-model URLs, conflicting provider and model headers, missing models or unresolved protocols, higher-priority credentials and competing registrations.

The preview omits URL paths, keys and header values. Check the actual destination in the source file before confirming, especially for HTTP, which exposes credentials and traffic in transit. If applying or saving fails, Relay attempts rollback. Check current registrations and backups before retrying; don’t remove native entries on failure.

**Undo:** Put the original `models.json` back first. Switch away from models that will disappear. `/relay undo` offers the newest retained `*-migration.json` snapshot. Confirming restores the **entire** pre-migration Relay configuration, including selections and preferences, replacing later changes. Relay backs up the current state before restoring changes. Use `/relay backup` for a specific retained snapshot. Neither command restores native files.

## Return to native Pi

1. Run **`/relay export`**. Choose all saved current relays (providers without one are skipped), or select at most one relay per provider. Deselect a choice before replacing it. **A manually selected disabled relay becomes enabled if you install the file.**
2. Enter a separate new path, e.g. `models.export.json` in a private working directory. Review the counts and warnings. Confirming first backs up all Relay profiles locally (`*-export.json`). The file can contain **plain-text secrets**. Export refuses existing files and the agent directory’s `models.json`, `auth.json`, `settings.json`, `relay-profiles.json` and `relay-diagnostics.json` paths, even if those files don’t exist. It neither installs the file nor switches relays.
3. Back up `models.json` and `relay-profiles.json`. Review the exported `providers` and manually merge them into Pi’s `models.json`, preserving unrelated entries and resolving duplicate names. If there was no native file, install the reviewed copy as `models.json`. Check URLs, credentials, headers and environment variables before use.
4. Disable Relay or remove it using your installation source (`pi remove npm:pi-relay-menu` or `pi remove https://github.com/Starlight0798/pi-relay-menu`). Restart Pi **without Relay** and verify models and requests. Keep backups until this works. To revert, restore the previous native file (or remove the newly installed copy), restore profiles if needed, re-enable or reinstall Relay and restart.

**Not a backup:** Native export writes static provider settings, active model definitions and typed overrides, not a resolved catalog. It omits switching, history, favorites, notes, preferences, `modelMap`, `rank`, `label` and dormant `inherit` definitions. Pi merges by type and ID, so `replace` cannot hide built-ins. Provider `api` won’t change inherited protocols. Inherited models, missing APIs and override targets depend on the destination Pi catalog. Check aliases and protocols manually.

## Terminal menu

The home screen lists enabled relays for the current provider (for example, `openai`). When history is available, press **Tab** and **Enter** on **Switch back**, or run **`/relay last`**. After switching from A to B, successive calls select A, then B. History is independent per provider and survives restarts. It is not inferred from old sort order. Removing or disabling either relay clears the pair. If another session changes the selection or destination settings, choose a relay manually.

Other actions:

- **Browse other providers** — Choose a provider, then a relay. Browsing alone does not change your configuration or switch the chat model.
- **Add relay** — The provider you’re browsing is filled in for you. You can enter a new provider name instead.
- **Manage relays & settings** — Edit individual relays, make bulk changes by site, run diagnostics, check configuration, configure provider defaults and models, import or export data, manage backups, and customize the menus, language, and status bar. You can manage all providers here, not just the one on the home screen.

### Keyboard controls

- **Enter** switches to the highlighted relay and returns to the conversation. To manage it instead, press **→** with the filter empty.
- **Tab** jumps between relays and tools on the home screen. Use **↑/↓** to move, **PgUp/PgDn** to change pages, and **Home/End** to jump to the first or last item. Long URLs expand automatically. If the details don’t fit, follow the prompt to page through them with **Tab**.
- **Type or paste** a name, domain, or note to filter the list. Chinese text works too. **Esc** clears the filter first, then goes back one level. At the entry screen, **Esc** exits. You can also select the **←** back option. Each subcommand starts at its own entry screen.
- Editing, marking favorites, and changing settings leave you on the same screen after saving. **Esc** cancels the current input or action, not previously saved changes. Going back restores the parent menu’s filter and cursor position. When adding a relay, explicitly choose to save and switch or just save. **Esc** saves nothing.
- The menu follows your Pi theme. In RPC mode, Pi uses native selection dialogs rather than terminal shortcuts.

**Ctrl+Shift+R** also opens the menu if your terminal supports it. The following commands are optional shortcuts.

| Action | Command | What it does |
|---|---|---|
| Switch relays | `/relay openai` | Open the relay list for a specific provider without changing the selected model. |
| Switch back | `/relay last` | Toggle the last two relays for the selected model’s provider. |
| Manage a relay | `/relay manage` | Mark favorites, add notes, duplicate, enable, disable, edit, or delete. Numbers distinguish entries with the same name. |
| Add, edit, or remove | `/relay add`, `/relay edit`, `/relay remove` | Edit one field at a time. The old key is never displayed. Leave the key blank to keep it, or press Esc to cancel. |
| Map models or configure the protocol | `/relay map`, `/relay advanced` | Set [model aliases](#map-model-ids-by-site) or [site-specific overrides](#configure-headers-and-compatibility-by-site). |
| Configure a provider | `/relay provider` | Edit shared defaults or the whole custom model array. |
| Manage models | `/relay models` | Choose a catalog mode, manage definitions, edit or reset typed overrides. |
| Inspect effective configuration | `/relay inspect` | Preview a relay and model, field sources and mapping without switching. URLs, keys and header values are hidden. |
| Migrate from Pi | `/relay migrate` | Preview and activate compatible native providers. |
| Undo migration | `/relay undo` | Restore the latest retained pre-migration Relay snapshot. |
| Export to Pi | `/relay export` | Write a separate native `models.json`-format file. |
| Browse other providers | `/relay overview` | List all providers, including the current one. |
| Manage sites in bulk | `/relay sites` | Select relays across providers to switch, update keys or URLs, edit notes, manage favorites, enable, disable, delete, or run diagnostics. |
| Test relays | `/relay test` | Test one, several, or all enabled relays. No request is sent by default. |
| Check configuration | `/relay check` | Run a read-only offline check, including disabled relays. |
| Import or export | `/relay transfer` | Import from a file or pasted text. Export a full, partial, or redacted configuration. |
| Back up or restore | `/relay backup` | Create a manual backup, inspect snapshots, or restore one. |
| Adjust settings | `/relay settings` | Change the language, status bar, sort order, or diagnostic timeout (1–60 seconds). |
| Change language | `/relay language` | Choose English or 简体中文. |

**Bulk operations** group relays by URL scheme, host, and port. Each relay keeps its own path and API key unless you explicitly choose a bulk key update. Only one relay per provider can be active at a time. Disabling or deleting the active relay removes its override and restores the original provider configuration. It does not select another site automatically.

Switches and edits affect the current session and the configuration on disk. Other open sessions keep their selections until you switch relays there or run `/reload`.

## Diagnostics and profile transfer

### Check configuration

**Manage relays & settings → Check configuration** distinguishes duplicate relays from variants sharing the same endpoint within a provider. It flags plain HTTP, credential precedence, shared alias targets and mappings inconsistent with custom model lists. Findings are advisory: a model without a mapping can still use its original ID. No requests, writes or automatic fixes. If an invalid URL blocks loading, use the reported provider and relay positions to locate it in the file.

### Test a relay

Home shows cached manual tests only. **Network 23ms** means connectivity, **Model list 86ms** means the list endpoint worked, and **Model** refers only to the tested model. Newer failures show their cause; network success cannot mask a failed model request. After 15 minutes or a change of key, URL or effective headers, the label reads **Untested**. There are no background probes.

- **Network checks** connect directly to the target to check DNS, TCP, and, for HTTPS, TLS. They do not send an API key.
- **Model list checks** ask for confirmation before sending the key. A site that lacks a model list endpoint may still serve the model.
- **Live model tests** ask you to confirm the potential cost before sending a standalone `Hi` without your conversation history. Batch tests contact selected relays one at a time. Diagnostics do not follow redirects, retry automatically, or fail over to another relay.

Diagnostics support `openai-completions`, `openai-responses`, `anthropic-messages`, and `google-generative-ai`. They use each relay’s plain-text key, custom headers, and protocol. They do not reproduce all of Pi’s inherited settings, OAuth, third-party extensions, or streaming behavior. Latency is not generation speed. Recent results are cached separately in `relay-diagnostics.json` for 15 minutes.

### Import and export

Unlike `/relay migrate`, **`/relay transfer`** imports from a file or pasted text without switching relays or importing global settings. Review the preview before confirming. Imports require literal credentials and headers; don’t use them to move environment references.

- **Relay profiles:** New providers include their shared configuration. Different shared fields (including modes, models or overrides) skip the entire existing group. Duplicates are skipped; conflicting relay names or IDs can be saved separately.
- **Pi `models.json` or repeated `"openai": {...},` snippets:** Only convertible relay settings are imported, not models, override maps or `authHeader`. Check any suggested missing URL for existing overrides.
- **File paths:** Use absolute paths or paths relative to Pi’s current working directory. Full and partial exports can contain plain-text keys. Exports never overwrite existing files. Redacted exports retain only the provider, relay name, and site origin. Check names before sharing. Redacted exports cannot be used for recovery.

### Backups and recovery

The extension automatically backs up your configuration before bulk operations, disabling or deleting relays, imports, restores, and similar changes. It keeps the 10 most recent snapshots in `relay-profiles.json.backups/`. Unlike a merge import, restoring a snapshot replaces your settings and relay selections.

Concurrent writes use a directory lock, a three-way merge, and atomic file replacement. If there’s a conflict, reopen the menu. If a lock times out after a crash, make sure no process is writing before removing the leftover empty `relay-profiles.json.lock` directory. If a corrupt configuration prevents the menu from opening, move the damaged file aside first, then restore a backup.

## Manage a provider in one file

For built-in models, leave `models` unset. For a new provider, `/relay add` → save without switching, set `defaults.api` for chat in `/relay provider`, then add models in `/relay models`. Select the relay via `/relay overview`, then a chat model via `/model`. Only a provider with a current relay is registered. Removing its last relay keeps shared definitions. Switch away from a model before removing it.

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

## Configure headers and compatibility by site

Most sites need only a URL and a key. For additional settings, run `/relay advanced`, select a site, choose a field to edit, and confirm to save. The editor shows only that site’s overrides. It doesn’t copy shared defaults into the relay configuration.

| Field | What to enter | How to restore inheritance |
|---|---|---|
| `User-Agent` | One line of plain text, such as `my-client/1.0`, without quotes | Clear the field to remove only this site’s User-Agent override. |
| `headers` | A JSON object, such as `{"X-Client": "pi", "User-Agent": "my-client/1.0"}` | Delete individual keys or enter `{}` to remove all header overrides for this site. |
| `compat` | A JSON object, as shown below | Delete individual keys or enter `{}` to remove all compatibility overrides for this site. |

For example, if an OpenAI Chat Completions endpoint requires DeepSeek formatting, paste just this object into the `compat` editor, without an outer `"compat":` key:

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

- **When changes apply:** Confirmed changes to the active site take effect on the next request. Editing another site doesn’t switch to it. Each switch starts from the original provider configuration, not the previous site’s overrides. Run `/reload` after manual file edits.
- **Precedence:** Relay headers and supported `compat` fields win over typed overrides, then custom model values, provider defaults and Pi’s base values. Headers merge case-insensitively. `chatTemplateKwargs`, `chatTemplateArgs`, `openRouterRouting` and `vercelGatewayRouting` merge one level deeper. Use `/relay inspect` to review sources; it is a preview, not a network trace.
- **Protocol:** A relay `api` overrides chat protocols, not image or classifier APIs. Leave it unset to use the custom model API, provider default or inherited chat protocol. Only fields supported by the protocol take effect. Avoid registering the same provider from multiple extensions.

## Simple v1 example

This `relay-profiles.json` selects English and uses the paid relay by default for `openai`:

```json
{
  "version": 1,
  "settings": { "language": "en" },
  "providers": {
    "openai": {
      "current": "paid-relay",
      "relays": [
        {
          "id": "free-relay",
          "name": "Community relay",
          "baseUrl": "https://free.example.com/v1",
          "apiKey": "sk-example-free",
          "api": "openai-completions",
          "headers": { "User-Agent": "my-client/1.0" },
          "compat": { "supportsStore": false, "maxTokensField": "max_tokens" },
          "modelMap": { "gpt-4o": "vendor/gpt-4o" }
        },
        {
          "id": "paid-relay",
          "name": "Paid relay",
          "baseUrl": "https://paid.example.com/v1",
          "apiKey": "sk-example-paid"
        }
      ]
    }
  }
}
```

The extension generates relay IDs automatically and uses them only inside the configuration file. In the menu, select a relay by name.

## Security

**Trust the destination, not just the file.** Pi may prioritize runtime (`--api-key`) or stored (`auth.json`) credentials. Relay blocks activation when it detects these sources and unregisters affected relays at session start. Native headers can follow a provider to another site; Relay can block a URL change when the native entry still supplies headers. Back up and remove the migrated entry and restart before switching. Keep site secrets out of shared defaults, definitions and overrides.

**Environment references:** v2 accepts `$NAME` and `${NAME}` in API keys and headers, including model headers. Pi resolves references for requests. Migration and native export keep the reference text, not its resolved value. Use `$$` for a literal dollar sign. Leading `!command` credentials and headers are rejected, not executed by Relay. Pi itself can execute commands from native files: never install untrusted JSON. Only trusted local v2 backups may restore referenced credentials through `/relay backup`; guard the backup directory too.

**Literal keys and headers are plain text.** Manual diagnostics don’t expand variables or use Pi’s session credentials. Keyed probes are skipped if the key or a probe header contains `$`. Use Pi itself to verify authentication.

- Never commit `relay-profiles.json` to Git or share it publicly.
- Revoke old keys promptly when you replace them or suspect a leak.
- Install extensions only from trusted sources. Pi extensions have the full permissions of the Pi process.

The extension does not log API keys. New keys and pasted values are visible in the terminal during entry, as are headers while you edit them. Keep credentials out of names, notes, and URLs. Use trusted HTTP(S) endpoints, preferably HTTPS. URLs with embedded credentials, query strings, or fragments are not supported.

Treat backups and unredacted exports as carefully as the main configuration file. New files on Unix have permissions `0600`. On Windows, check the directory’s access control list (ACL).

## Development and verification

Use a Node.js version that supports TypeScript type stripping (Node.js 24 or later recommended):

```sh
npm ci
npm run check
npm test
```

Tests use temporary directories and loopback services. No real API key is needed.
