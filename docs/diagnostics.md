# Check configuration and test relays

[pi-relay-menu](../README.md) · [简体中文](diagnostics.zh-CN.md)

## Start offline

Run `/relay check` and select a finding. Depending on the issue, you can compare settings, inspect the effective configuration, edit a relay or fix a model mapping. For example, if two Pi IDs map to one target, open the mapping and change it only if the alias was unintentional. Return to check again. `/relay inspect` also works independently, without switching.

**Manage relays & settings → Checks & diagnostics → Check configuration** distinguishes duplicate relays from variants sharing the same endpoint within a provider. It flags plain HTTP, credential precedence, shared alias targets and mappings inconsistent with custom model lists. Findings are advisory: a model without a mapping can still use its original ID. No requests, writes or automatic fixes. If an invalid URL blocks loading, use the reported provider and relay positions to locate it in the file.

## Choose a test with `/relay test`

- **Network checks** connect directly to the target to check DNS, TCP, and, for HTTPS, TLS. They do not send an API key.
- **Model list checks** ask for confirmation before sending the key. A site that lacks a model list endpoint may still serve the model.
- **Live model tests** ask you to confirm the potential cost before sending a standalone `Hi` without your conversation history. Batch tests contact selected relays one at a time. Diagnostics do not follow redirects, retry automatically, or fail over to another relay.

If the key or a probe header contains `$`, keyed probes are skipped. Check [credential handling](configuration.md) before testing in Pi. Diagnostics support `openai-completions`, `openai-responses`, `anthropic-messages`, and `google-generative-ai`. They use each relay’s plain-text key, custom headers, and protocol. They do not reproduce all of Pi’s inherited settings, OAuth, third-party extensions, or streaming behavior. Latency is not generation speed. Recent results are cached separately in `relay-diagnostics.json` for 15 minutes.

## Read the result

After a failure, inspect the affected relay or edit its details, headers or mappings. If multiple tests fail, choose a relay first. Check credentials and permissions for 401/403, path and model ID for 404, quota or rate limits for 429, and network and service health for timeouts. Leaving the result does not retry.

Home shows cached manual tests only. For example, **Network 23ms** means connectivity, **Model list 86ms** means the list endpoint worked, and **Model** refers only to the tested model. Newer failures show their cause; network success cannot mask a failed model request. After 15 minutes or a change of key, URL or effective headers, the label reads **Untested**. There are no background probes.
