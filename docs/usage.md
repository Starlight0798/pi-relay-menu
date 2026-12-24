# Switch and manage relays

[pi-relay-menu](../README.md) · [简体中文](usage.zh-CN.md)

## Add your first relay

With no relays, `/relay` opens a welcome screen with quick help, language selection and setup options. If Pi has a `models.json`, migration and activation come first. [Import](migration.md) only adds entries; it doesn’t switch relays.

1. Run `/relay add` in the terminal. Choose a provider Pi knows (such as `openai`) to reuse its catalog, or name a custom provider. When browsing a provider, the form starts with that provider.
2. Give the relay a name and enter the base URL and key. The guided terminal form masks the key. Use a literal or `$NAME` (saving a reference upgrades the file to v2). Pick the API protocol your site supports; for a custom provider, set up its first model using an ID from the site.
3. Review the destination, protocol and model. You can edit details or [test the draft](diagnostics.md) before saving. Choose **save and switch** or **save only**. Press **Esc** at review to discard the draft. To finish setup later, leave the first model blank, save only and follow [Models](models.md).
4. Open `/relay` to switch. The active relay in this session comes first, then favorites, then the rest by most recent use by default. Disabled relays stay out of the switcher.
5. Use `/model` to choose a chat model. The status bar follows its provider, showing the relay and any alias. No override means no indicator. Turn it off in `/relay settings`.

## Everyday shortcuts

- **Move a chat to a backup endpoint.** Suppose `openai` has two relays named `Work` and `Backup`. With an `openai` model selected and `Work` active, type `/relay use Backup`. Use `/relay last` to go back. `/relay use openai Backup` targets that provider explicitly. Use the exact name, not a search fragment. If two relays share a name, pick one in the menu.
- **Rotate a gateway key.** If several providers share a gateway, open `/relay sites`, check the selected relays and update only those that use the same new key.
- **Edit without switching.** Filter by domain and press **Ctrl+E**. For a site's model IDs, see [Remote model lists](models.md). The management menu groups related tools; `/relay manage` takes you directly to individual relays.
- **Use Pi’s own settings again.** Choose **Use native Pi configuration** in `/relay`. Confirming clears that provider’s saved selection and switch-back history and removes its override in this session. It doesn’t disable or delete any relay. Select a saved relay to switch back. If the model exists only in Relay, switch to a native model first. This is different from [exporting a native file](migration.md).

## Terminal menu

The home screen lists enabled relays for the current provider (for example, `openai`). When history is available, press **Tab** and **Enter** on **Switch back**, or run **`/relay last`**. After switching from A to B, successive calls select A, then B. History is independent per provider and survives restarts. It is not inferred from old sort order. Removing or disabling either relay clears the pair. If another session changes the selection or destination settings, choose a relay manually.

Other actions:

- **Browse other providers** — Choose a provider, then a relay. Browsing alone does not change your configuration or switch the chat model.
- **Add relay** — The provider you’re browsing is filled in for you. You can enter a new provider name instead.
- **Manage relays & settings** — Tools for all providers are grouped under **Relays**, **Providers & models**, **Checks & diagnostics**, **Import, export & recovery**, and **Preferences**. For example, choose **Relays** to edit one relay or update a whole site.

### Keyboard controls

- **Enter** switches to the highlighted relay and returns to the conversation. To manage it instead, press **Ctrl+E** even while filtering, or **→** with the filter empty.
- **Tab** jumps between relays and tools on the home screen. Use **↑/↓** to move, **PgUp/PgDn** to change pages, and **Home/End** to jump to the first or last item. Long URLs expand automatically. If the details don’t fit, follow the prompt to page through them with **Tab**.
- **F1** shows shortcuts on the relay list. **F2** manages the highlighted relay, **F3** opens tests and **F4** toggles favorite status.
- **Type or paste** a name, domain, or note for fuzzy search. Chinese text works too. **Esc** clears the filter first, then goes back one level. At the entry screen, **Esc** exits. You can also select the **←** back option. Each subcommand starts at its own entry screen.
- Editing, marking favorites, and changing settings leave you on the same screen after saving. **Esc** cancels the current input or action, not previously saved changes. Going back restores the parent menu’s filter and cursor position. When adding a relay, explicitly choose to save and switch or just save. **Esc** saves nothing.
- The menu follows your Pi theme. In RPC mode, Pi uses native selection dialogs rather than terminal shortcuts.

**Ctrl+Shift+R** also opens the menu if your terminal supports it. The following commands are optional shortcuts.

| Action | Command | What it does |
|---|---|---|
| Switch relays | `/relay openai` | Open the relay list for a specific provider without changing the selected model. |
| Switch by exact name | `/relay use <name>` or `/relay use <provider> <name>` | Specify the provider to target it explicitly. |
| Switch back | `/relay last` | Toggle the last two relays for the selected model’s provider. |
| Manage a relay | `/relay manage` | Mark favorites, add notes, duplicate, enable, disable, edit, or delete. Numbers distinguish entries with the same name. |
| Add, edit, or remove | `/relay add`, `/relay edit`, `/relay remove` | Edit one field at a time. The old key is never displayed. Leave the key blank to keep it, or press Esc to cancel. |
| Map models or configure the protocol | `/relay map`, `/relay advanced` | Set [model aliases](models.md) or [site-specific overrides](configuration.md). |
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

## Two sessions, two destinations

Suppose you switch from `Work` to `Backup` in terminal A. New sessions start with `Backup`, but terminal B can still be using `Work`. Even the same relay name can hide a change of settings. In B, open `/relay` → **Review saved selection**. Confirm to adopt the saved settings in B without rewriting the file, or cancel to keep B as it is. Use `/reload` to reload the full configuration.
