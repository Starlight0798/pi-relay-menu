import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ExtensionContext, ProviderConfig } from '@earendil-works/pi-coding-agent';
import { agentDir } from './storage.ts';
import type { ProviderProfiles } from './types.ts';
import type { ResolvedRelay } from './provider.ts';
import { buildCatalog } from './catalog.ts';
import { nativeText } from '../i18n/native.ts';

// Pi resolves $NAME and ${NAME} in extension credentials and headers at request
// time. Never expand them in the extension or persist a resolved value.
export function registration(registry: ExtensionContext['modelRegistry'] | undefined,
  provider: string, group: ProviderProfiles, relay: ResolvedRelay): ProviderConfig {
  const { baseUrl, apiKey, headers, authHeader } = relay;
  const models = registry ? buildCatalog(registry, provider, group, relay) : relay.catalog;
  return { baseUrl, apiKey, headers, models, ...(group.providerName && { name: group.providerName }), ...(authHeader !== undefined && { authHeader }) };
}

export function needsBaseline(group: ProviderProfiles) {
  return !!(group.modelMode || group.modelOverrides || group.imageModelOverrides || group.classifierModelOverrides);
}

// Materialize merge-mode models before Pi picks the initial model. A live
// registry is not available to extension factories until session_start.
export async function withBaseline<T>(fn: (registry: ExtensionContext['modelRegistry']) => T) {
  const { ModelRuntime, ModelRegistry } = await import('@earendil-works/pi-coding-agent');
  const { InMemoryCredentialStore } = await import('@earendil-works/pi-ai');
  const runtime = await ModelRuntime.create({ modelsPath: null, credentials: new InMemoryCredentialStore(),
    allowModelNetwork: false, refreshOnCreate: false });
  try { return await fn(new ModelRegistry(runtime)); }
  finally { await runtime.dispose(); }
}

type NativeProvider = { baseUrl?: string; apiKey?: unknown; headers?: unknown; models?: unknown[];
  modelOverrides?: object; imageModelOverrides?: object; classifierModelOverrides?: object };

// Pi merges native headers even when an extension registers a different URL.
// Never redirect them to a second endpoint while the native entry is loaded.
export async function nativeHeaderGuard() {
  let providers: Record<string, NativeProvider> = {};
  try {
    providers = JSON.parse(await readFile(join(agentDir(), 'models.json'), 'utf8')).providers ?? {};
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(nativeText.unsafe);
  }
  return (provider: string, relay: ResolvedRelay) => {
    const entry = Object.hasOwn(providers, provider) && providers[provider];
    if (!entry || (!entry.baseUrl && !entry.models && !entry.apiKey && !entry.modelOverrides && !entry.imageModelOverrides && !entry.classifierModelOverrides) || entry.baseUrl === relay.baseUrl) return;
    const models = [...(entry.models ?? []), ...Object.values(entry.modelOverrides ?? {}),
      ...Object.values(entry.imageModelOverrides ?? {}), ...Object.values(entry.classifierModelOverrides ?? {})];
    if (entry.headers || models.some(m => m?.headers)) throw new Error(nativeText.unsafe);
  };
}
