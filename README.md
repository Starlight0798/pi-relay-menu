# pi-relay-menu

English | [简体中文](https://github.com/Starlight0798/pi-relay-menu/blob/main/README.zh-CN.md)

Type **`/relay`** in [Pi](https://pi.dev/) to switch API endpoints without changing provider names or losing Pi’s built-in model lists. Manage relays, test connectivity, and switch back with `/relay last`. No local proxy or background service is needed.

![Pi relay menu with three example endpoints and the backup relay highlighted](https://raw.githubusercontent.com/Starlight0798/pi-relay-menu/main/assets/preview.png)

## Install or upgrade

Install from npm in your terminal:

```sh
pi install npm:pi-relay-menu
```

Run `/reload` in an open Pi session, then `/relay language` → **English** to switch from the default Simplified Chinese. Open `/relay` to add your first endpoint. For future updates, run `pi update npm:pi-relay-menu` and `/reload`.

**GitHub alternative:** `pi install https://github.com/Starlight0798/pi-relay-menu`. Existing GitHub users can continue with `pi update https://github.com/Starlight0798/pi-relay-menu`. To switch to npm, first run `pi remove https://github.com/Starlight0798/pi-relay-menu`. If you installed a standalone `index.ts` before v0.2.0, remove that copy too. Load only one copy at a time.

The default configuration file is `~/.pi/agent/relay-profiles.json` on macOS and Linux, or `%USERPROFILE%\.pi\agent\relay-profiles.json` on Windows. Set `PI_CODING_AGENT_DIR` to use a different Pi configuration directory. Existing v1 files need no migration. The extension does not modify `models.json` or `auth.json`.

## Choose your language (v0.4.0)

The interface defaults to **Simplified Chinese**, regardless of your system language. To switch to English for the first time:

1. Run **`/relay language`**, or open **`/relay` → 管理线路与设置 (Manage relays & settings) → 界面语言 / Language**.
2. Select **English**. To switch back, select **简体中文**.

You can also open the language picker from `/relay settings`. Menus switch languages immediately in the current session. Run `/reload` to refresh command descriptions, and run `/reload` in other open sessions to pick up the change.

Your choice is saved in the same `relay-profiles.json` file. The optional `settings.language` field accepts `"en"` or `"zh-CN"`. Existing commands, configuration, and saved data work unchanged.

## Quick start

With no relays configured, `/relay` opens a welcome screen. Add your first relay, import from Pi’s `models.json` or an existing profiles file, read quick help, or change languages. Imports require preview and confirmation and never switch relays. Once a relay exists, `/relay` opens the list directly.

1. Open **`/relay` → Add relay**. Enter an existing Pi provider such as `openai`, a relay name, the base URL, and a plain-text API key. You can also specify the API protocol. Choose whether to switch to the new relay immediately. For a brand-new provider, save without switching, then [configure its models](#manage-a-provider-in-one-file) first.
2. Run **`/relay`** and select a relay to switch to it. The current session’s active relay appears first, followed by favorites. By default, the rest are sorted by most recent use. Fuzzy search matches names, domains, and notes. Disabled relays appear only in management menus.
3. When you change models with **`/model`**, the status bar follows the selected provider. It shows the active relay and any configured model alias, or nothing if no override applies. You can turn this display off in settings.

### Terminal menu

The home screen lists enabled relays for the current provider (for example, `openai`). When history is available, press **Tab** and **Enter** on **Switch back**, or run **`/relay last`**. After switching from A to B, successive calls select A, then B. History is independent per provider and survives restarts. It is not inferred from old sort order. Removing or disabling either relay clears the pair. If another session changes the selection or destination settings, choose a relay manually.

Other actions:

- **Browse other providers** — Choose a provider, then a relay. Browsing alone does not change your configuration or switch the chat model.
- **Add relay** — The provider you’re browsing is filled in for you. You can enter a new provider name instead.
- **Manage relays & settings** — Edit individual relays, make bulk changes by site, run diagnostics, check configuration, configure provider defaults and models, import or export data, manage backups, and customize the menus, language, and status bar. You can manage all providers here, not just the one on the home screen.

#### Keyboard controls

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
| Configure a provider | `/relay provider` | Edit shared defaults and custom chat models for a provider. |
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

## Diagnostics and data migration

### Check configuration

**Manage relays & settings → Check configuration** distinguishes duplicate relays from variants sharing the same endpoint within a provider. It flags plain HTTP, credential precedence, shared alias targets and mappings inconsistent with custom model lists. Findings are advisory: a model without a mapping can still use its original ID. No requests, writes or automatic fixes. If an invalid URL blocks loading, use the reported provider and relay positions to locate it in the file.

### Test a relay

Home shows cached manual tests only. **Network 23ms** means connectivity, **Model list 86ms** means the list endpoint worked, and **Model** refers only to the tested model. Newer failures show their cause; network success cannot mask a failed model request. After 15 minutes or a change of key, URL or effective headers, the label reads **Untested**. There are no background probes.

- **Network checks** connect directly to the target to check DNS, TCP, and, for HTTPS, TLS. They do not send an API key.
- **Model list checks** ask for confirmation before sending the key. A site that lacks a model list endpoint may still serve the model.
- **Live model tests** ask you to confirm the potential cost before sending a standalone `Hi` without your conversation history. Batch tests contact selected relays one at a time. Diagnostics do not follow redirects, retry automatically, or fail over to another relay.

Diagnostics support `openai-completions`, `openai-responses`, `anthropic-messages`, and `google-generative-ai`. They use each relay’s plain-text key, custom headers, and protocol. They do not reproduce all of Pi’s inherited settings, OAuth, third-party extensions, or streaming behavior. Latency is not generation speed. Recent results are cached separately in `relay-diagnostics.json` for 15 minutes.

### Import and export

Imports only add entries. They never change your current selections or global settings. Review and confirm the preview before anything is written.

- **Native configurations:** New providers bring their shared settings and custom models with them. If an existing provider’s `defaults` or `models` differ from the import, the entire provider group is skipped. Duplicates are skipped. You can save entries with conflicting names or IDs separately, one at a time.
- **Pi `models.json` and repeated `"openai": {...},` snippets:** Only convertible relays with plain-text keys are imported, not model definitions. If a URL is missing, check whether Pi’s URL has already been overridden. Credentials supplied by commands or variables are not converted.
- **File paths:** Use absolute paths or paths relative to Pi’s current working directory. Full and partial exports can contain plain-text keys. Exports never overwrite existing files. Redacted exports retain only the provider, relay name, and site origin. Check names before sharing. Redacted exports cannot be used for recovery.

### Backups and recovery

The extension automatically backs up your configuration before bulk operations, disabling or deleting relays, imports, restores, and similar changes. It keeps the 10 most recent snapshots in `relay-profiles.json.backups/`. Unlike a merge import, restoring a snapshot replaces your settings and relay selections.

Concurrent writes use a directory lock, a three-way merge, and atomic file replacement. If there’s a conflict, reopen the menu. If a lock times out after a crash, make sure no process is writing before removing the leftover empty `relay-profiles.json.lock` directory. If a corrupt configuration prevents the menu from opening, move the damaged file aside first, then restore a backup.

## Manage a provider in one file

**For a provider with built-in models**, run `/relay provider`, select the provider, and edit its defaults. For example, enter `{"headers":{"User-Agent":"my-client/1.0"},"compat":{"sendSessionAffinityHeaders":true}}`. Leave `models` unset so new built-in models continue to appear as Pi adds them. You can also keep using Pi’s `models.json`.

**For a new provider:**

1. Run `/relay add`, enter a new provider name, and save the relay without switching.
2. Run `/relay provider` and set the default API protocol. Then open the custom chat model editor and paste a JSON array of models.
3. Go to **`/relay` → Browse other providers** and select a relay. Then choose a model with `/model`.

The extension registers only providers with a selected relay. Deleting the last relay does not delete the provider’s shared definitions.

**Precedence**, from highest to lowest: relay overrides, custom model settings, provider `defaults`, then Pi’s base values. Shared headers merge by name, ignoring case. Never put site-specific credentials in shared headers. When editing defaults, keep the `!保留原值` placeholder to preserve the existing value of a header with the same name. Enter `{}` to clear defaults or `[]` to clear the custom model list.

**Setting `models` replaces the provider’s entire model list. It does not append to it.** Before removing a custom model that’s in use, switch to another provider.

Here’s a complete configuration. In the menu editors, paste only the `defaults` object or the `models` array itself.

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
        { "id": "primary", "name": "Primary", "baseUrl": "https://relay.example.com/v1",
          "apiKey": "example-key", "modelMap": { "flash": "vendor/flash" } }
      ]
    }
  }
}
```

Each custom chat model needs a unique `id` and a protocol set via `api` or `defaults.api`. By default, the name is the ID, input is text only, reasoning is off, the context window is 128,000 tokens, maximum output is 16,384 tokens, and estimated cost is zero. You can also set `thinkingLevelMap`, `compat`, and `cost` (`input`, `output`, `cacheRead`, `cacheWrite`). Model entries cannot specify their own URLs, API keys, or headers.

**Migrating from `models.json`:** Existing configurations still work. If you want to stop using `models.json`, back up both files, migrate shared settings, custom models, and relays one by one, then move `models.json` aside and restart Pi to verify the result. Keep `models.json` if you rely on unsupported fields such as `modelOverrides` or image generation models.

**Moving to another computer:** Install the extension, then copy the entire `relay-profiles.json` file to preserve selections and settings. A merge import is not a substitute for copying the file.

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
- **Inheritance:** Fields you set override the corresponding provider defaults. Omitted fields inherit their values. `chatTemplateKwargs`, `chatTemplateArgs`, `openRouterRouting`, and `vercelGatewayRouting` merge one level deeper by subkey. Pi’s explicit per-model `modelOverrides` still take precedence. Use the same capitalization for header names as in the shared configuration.
- **Model scope:** Without a custom model list, sites that set or inherit `compat` or `api` use a copy of the models available at session start or when you switch relays. These settings affect all regular chat models for that provider, not image, classification, or virtual models. Run `/reload` after adding models dynamically. Avoid having multiple extensions register the same provider name.
- **Protocol:** Leave `api` blank to keep each model’s original protocol. Setting it overrides the chat protocol. Older versions may have ignored `api` when it was the only field set, so check it after upgrading. Only `compat` fields supported by the chosen protocol take effect. They do not convert protocols or infer model capabilities.
- **Headers:** Site-specific headers do not support `!command` values. Pi still resolves `$VARIABLE` references. Never put private headers meant for one site in shared provider settings. Headers are stored in plain text, just like API keys.

## Example configuration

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

**Use only relays you trust.** Before reusing a provider name, check for credentials supplied through `--api-key` or `auth.json`. Higher-priority credentials may override the relay key and be sent to that site instead.

**API keys are stored in plain text in local JSON files.**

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

Tests use temporary directories and loopback services. No real API key is needed. The extension has been verified with Pi 1.11.0 on macOS. It has not yet been tested on Windows or Linux hardware.
