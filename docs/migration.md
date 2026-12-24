# Migration, export and backups

[pi-relay-menu](../README.md) · [简体中文](migration.zh-CN.md)

## Migrate from Pi `models.json`

1. Back up `models.json` separately. **`/relay migrate`** reads the complete native file from Pi’s configuration directory. It checks each catalog against an independent Pi registry **that neither loads the source file nor fetches models**. This does not verify credentials or contact the site.
2. Review the providers, origins, model and override counts, skipped entries and any HTTP warning. **One confirmation** backs up the previous Relay configuration, saves v2 and activates one current relay per accepted provider in this session. Cancel or no eligible providers: no migration. Neither `models.json` nor `auth.json` is edited.
3. Check `/relay inspect`, `/relay check` and `/model`. **Verify independently:** the live registry can still contain native settings. With Pi closed, temporarily remove **only migrated provider entries** from the live `models.json` after making a backup (move the file aside only if everything migrated). Keep skipped entries. Restart Pi with Relay enabled, check endpoints, models and overrides again, and try the features you use on trusted sites. Real requests may cost money. Restore the original file and restart if anything is missing.

Migration uses `merge`, keeps credentials, headers and `authHeader` on the relay, and carries over supported model definitions, overrides and API/compatibility settings. It skips **whole providers** and reports why. Matching profiles are skipped on repeat runs; conflicting local providers are never overwritten or combined. Other reasons include duplicate fields, unsupported settings, OAuth or `!command`, missing keys or invalid URLs, differing per-model URLs, conflicting provider and model headers, missing models or unresolved protocols, higher-priority credentials and competing registrations.

The preview omits URL paths, keys and header values. Check the actual destination in the source file before confirming, especially for HTTP, which exposes credentials and traffic in transit. If applying or saving fails, Relay attempts rollback. Check current registrations and backups before retrying; don’t remove native entries on failure.

**Undo:** Put the original `models.json` back first. Switch away from models that will disappear. `/relay undo` offers the newest retained `*-migration.json` snapshot. Confirming restores the **entire** pre-migration Relay configuration, including selections and preferences, replacing later changes. Relay backs up the current state before restoring changes. Use `/relay backup` for a specific retained snapshot. Neither command restores native files.

## Use native settings without uninstalling

To stop overriding a provider, return it to Pi’s native settings in `/relay`. The saved relay stays enabled. This doesn’t recreate native entries you removed. Restore those from your backup and restart Pi if needed. To use your relay settings **without the extension**, follow the export steps below.

## Export to native Pi

1. Run **`/relay export`**. Choose all saved current relays (providers without one are skipped), or select at most one relay per provider. Deselect a choice before replacing it. **A manually selected disabled relay becomes enabled if you install the file.**
2. Enter a separate new path, e.g. `models.export.json` in a private working directory. Review the counts and warnings. Confirming first backs up all Relay profiles locally (`*-export.json`). The file can contain **plain-text secrets**. Export refuses existing files and the agent directory’s `models.json`, `auth.json`, `settings.json`, `relay-profiles.json` and `relay-diagnostics.json` paths, even if those files don’t exist. It neither installs the file nor switches relays.
3. Back up `models.json` and `relay-profiles.json`. Review the exported `providers` and manually merge them into Pi’s `models.json`, preserving unrelated entries and resolving duplicate names. If there was no native file, install the reviewed copy as `models.json`. Check URLs, credentials, headers and environment variables before use.
4. Disable Relay or remove it using your installation source (`pi remove npm:pi-relay-menu` or `pi remove https://github.com/Starlight0798/pi-relay-menu`). Restart Pi **without Relay** and verify models and requests. Keep backups until this works. To revert, restore the previous native file (or remove the newly installed copy), restore profiles if needed, re-enable or reinstall Relay and restart.

**Not a backup:** Native export writes static provider settings, active model definitions and typed overrides, not a resolved catalog. It omits switching, history, favorites, notes, preferences, `modelMap`, `rank`, `label` and dormant `inherit` definitions. Pi merges by type and ID, so `replace` cannot hide built-ins. Provider `api` won’t change inherited protocols. Inherited models, missing APIs and override targets depend on the destination Pi catalog. Check aliases and protocols manually.

## Transfer profiles

Unlike `/relay migrate`, **`/relay transfer`** imports from a file or pasted text without switching relays or importing global settings. Review the preview before confirming. Imports require literal credentials and headers; don’t use them to move environment references.

- **Relay profiles:** New providers include their shared configuration. Different shared fields (including modes, models or overrides) skip the entire existing group. Duplicates are skipped; conflicting relay names or IDs can be saved separately.
- **Pi `models.json` or repeated `"openai": {...},` snippets:** Only convertible relay settings are imported, not models, override maps or `authHeader`. Check any suggested missing URL for existing overrides.
- **File paths:** Use absolute paths or paths relative to Pi’s current working directory. Full and partial exports can contain plain-text keys. Exports never overwrite existing files. Redacted exports retain only the provider, relay name, and site origin. Check names before sharing. Redacted exports cannot be used for recovery.

## Backups and recovery

The extension automatically backs up your configuration before bulk operations, disabling or deleting relays, imports, restores, and similar changes. It keeps the 10 most recent snapshots in `relay-profiles.json.backups/`. Unlike a merge import, restoring a snapshot replaces your settings and relay selections.

Concurrent writes use a directory lock, a three-way merge, and atomic file replacement. If there’s a conflict, reopen the menu. If a lock times out after a crash, make sure no process is writing before removing the leftover empty `relay-profiles.json.lock` directory. If a corrupt configuration prevents the menu from opening, move the damaged file aside first, then restore a backup.
