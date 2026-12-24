# pi-relay-menu

English | [简体中文](README.zh-CN.md)

Type **`/relay`** in [Pi](https://pi.dev/) to switch API endpoints without changing the model you picked. Keep Pi’s models, add your own, or use a private gateway’s catalog. No proxy or background service needed.

![Pi’s relay switcher](https://raw.githubusercontent.com/Starlight0798/pi-relay-menu/main/assets/preview.png)

## Install or update

```sh
pi install npm:pi-relay-menu
```

In an open Pi session, run `/reload`, then **`/relay language` → English**. The default is Simplified Chinese. To update, run `pi update npm:pi-relay-menu` in your terminal and `/reload` in Pi.

## Quick start · v0.7.0

1. Run **`/relay add`**. Choose an existing provider such as `openai` to reuse its models, or create a custom provider and add its first model. The terminal guide walks you through the name, base URL, masked key and API protocol.
2. Review the destination and choose **save and switch** or **save only**. Use `/model` to pick a chat model. The status bar shows the active relay for its provider.
3. Open **`/relay`**, type a name, domain or note to filter, then press **Enter** to switch. Press **Ctrl+E** to manage the highlighted relay without clearing the filter.

**Need a backup during a chat?** If you named a relay `Backup`, run `/relay use Backup` or `/relay use openai Backup`. Names match exactly. Use `/relay last` to switch back, or **Use native Pi configuration** to stop overriding that provider without disabling the relay.

**Does your gateway use different model IDs?** In `/relay manage`, choose one relay and opt in to fetching its model list. Add a model, map an existing one to the site’s ID, or test it. You can also map IDs offline with `/relay map`.

## Already have `models.json`?

Back it up, then run **`/relay migrate`**. Review destinations and skipped providers before confirming. Relay backs up its profiles, saves compatible providers as v2 and activates them in this session. It never edits `models.json` or `auth.json`. [Verify the migration, undo it or export to native Pi](docs/migration.md).

**Compatibility commitment:** We’ll keep supporting both v1 and v2 `relay-profiles.json` files. No manual rewrite is required. When saving a v2 feature upgrades a v1 file, Relay preserves its existing catalog behavior.

## Before your first request

- Use a trusted HTTPS endpoint. Masking hides input, not storage: literal keys and headers are plain text in profiles, backups and unredacted exports. Keep them private. For v2, use `$RELAY_KEY` with the variable set in Pi’s environment.
- Start with `/relay check` (offline). Review shared headers before switching hosts. Pi credentials from `--api-key` or `auth.json` can block activation. Fetching a model list can send credentials; a live test can cost money.
- Switching updates this session and the saved selection. Other open sessions keep their own routes. Use **Review saved selection** in `/relay` to compare and sync, or run `/reload`.

## Guides

- [Menus, keyboard shortcuts and commands](docs/usage.md) · [Installation options, configuration and security](docs/configuration.md)
- [Models, aliases and catalog modes](docs/models.md) · [Migration, export and backups](docs/migration.md)
- [Diagnostics](docs/diagnostics.md) · [Troubleshooting](docs/troubleshooting.md)
