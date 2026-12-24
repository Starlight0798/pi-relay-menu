# Troubleshooting

[pi-relay-menu](../README.md) · [简体中文](troubleshooting.zh-CN.md)

Start with `/relay check`. It works offline. Use `/relay inspect` to see the protocol, model ID and source of each setting before sending anything.

## I switched, but my chat still uses the old site

1. Check the provider in `/model`. Switching a relay for `openai` won’t move a chat using an `anthropic` model. Browsing or saving a relay alone doesn’t activate it.
2. In the affected terminal, open `/relay`. If the saved selection differs, choose **Review saved selection** and compare before syncing. A second terminal can have different settings even for the same relay name.
3. If `/relay last` has no safe history, select the intended relay manually. `/relay use` requires the exact name of an enabled relay. Use `/relay manage` to find disabled entries. See [Switching and shortcuts](usage.md).

## My custom model is missing or the site rejects its ID

- Activate a relay for the custom provider, then check `/model`. In `/relay models`, `inherit` hides custom definitions; `replace` hides unlisted built-ins. Use `merge` if you need both.
- If Pi calls a model `chat-large` and one gateway expects `team/chat-large`, map `chat-large` → `team/chat-large` **on that relay** using `/relay map`. Don’t rename the shared definition. Verify the outgoing ID in `/relay inspect`.
- A missing list endpoint doesn’t rule out chat support. Check the site’s documented base path and API protocol, then enter the ID manually. See [Models and aliases](models.md).

## Activation is blocked or a request fails

- **Credential conflict:** Check for `--api-key`, `auth.json` credentials or native provider headers. Don’t forward an existing secret to a new host. Review [security and precedence](configuration.md) before changing anything.
- **Network failed:** Check the host, port and TLS certificate before testing authentication. **Network passed but authentication failed:** verify the intended key, required headers and access to the model. If using `$NAME`, make sure the variable is set in the environment that launches Pi. Keyed diagnostics skip references.
- **The model list works but chat fails:** check the mapped ID, protocol and permissions. A list result isn’t a chat test. Only confirm a [live test](diagnostics.md) if you accept the cost.

## Migration skipped a provider or I want to undo it

Keep skipped providers in `models.json`. Read the reason in the preview rather than deleting a conflicting profile. If you removed native entries, restore them from your own backup first. `/relay undo` replaces the entire Relay configuration, not native files. See [Migration and recovery](migration.md).
