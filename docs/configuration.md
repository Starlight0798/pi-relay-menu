# Configuration and security

[pi-relay-menu](../README.md) · [简体中文](configuration.zh-CN.md)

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

## Security

**Trust the destination, not just the file.** Pi may prioritize runtime (`--api-key`) or stored (`auth.json`) credentials. Relay blocks activation when it detects these sources and unregisters affected relays at session start. Native headers can follow a provider to another site; Relay can block a URL change when the native entry still supplies headers. Back up and remove the migrated entry and restart before switching. Keep site secrets out of shared defaults, definitions and overrides.

**Environment references:** v2 accepts `$NAME` and `${NAME}` in API keys and headers, including model headers. Pi resolves references for requests. Migration and native export keep the reference text, not its resolved value. Use `$$` for a literal dollar sign. Leading `!command` credentials and headers are rejected, not executed by Relay. Pi itself can execute commands from native files: never install untrusted JSON. Only trusted local v2 backups may restore referenced credentials through `/relay backup`; guard the backup directory too.

**Literal keys and headers are plain text.** Manual diagnostics don’t expand variables or use Pi’s session credentials. Keyed probes are skipped if the key or a probe header contains `$`. Use Pi itself to verify authentication.

- Never commit `relay-profiles.json` to Git or share it publicly.
- Revoke old keys promptly when you replace them or suspect a leak.
- Install extensions only from trusted sources. Pi extensions have the full permissions of the Pi process.

The extension does not log API keys. The guided terminal add flow masks key input, not the stored value. RPC prompts, pasted text and header editors may show secrets. Keep credentials out of names, notes, and URLs. Use trusted HTTP(S) endpoints, preferably HTTPS. URLs with embedded credentials, query strings, or fragments are not supported.

Treat backups and unredacted exports as carefully as the main configuration file. New files on Unix have permissions `0600`. On Windows, check the directory’s access control list (ACL).

## Development and verification

Use a Node.js version that supports TypeScript type stripping (Node.js 24 or later recommended):

```sh
npm ci
npm run check
npm test
```

Tests use temporary directories and loopback services. No real API key is needed.
