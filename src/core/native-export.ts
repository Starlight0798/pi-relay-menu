import { realpath, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { mergeCompat, mergeHeaders, modelMode } from './catalog.ts';
import { agentDir } from './storage.ts';
import type { ProviderProfiles, Relay, RelayConfig } from './types.ts';
import { validateConfig } from './validation.ts';

type Kind = 'chat' | 'image' | 'classifier';
type Fields = Pick<Relay, 'headers' | 'compat'>;

// Pi applies model fields last, whereas Relay gives the line priority. Drop shadowed
// model headers instead of copying the line's credentials into each model.
function applyLine<T extends Fields>(fields: T, kind: Kind, relay: Relay) {
  const result = { ...fields };
  if (fields.headers && relay.headers) {
    const names = new Set(Object.keys(relay.headers).map(k => k.toLowerCase()));
    result.headers = Object.fromEntries(Object.entries(fields.headers).filter(([k]) => !names.has(k.toLowerCase())));
  }
  if (fields.compat && relay.compat) {
    const patch = kind === 'classifier' ? Object.fromEntries(Object.entries(relay.compat)
      .filter(([k]) => k === 'imageInput' || k === 'sendImageOptInHeader')) : relay.compat;
    result.compat = mergeCompat(fields.compat, patch);
  }
  return result;
}

// Export sparse definitions, never a registry snapshot (which may contain resolved secrets).
function nativeProvider(group: ProviderProfiles, relay: Relay) {
  const { baseUrl, apiKey, authHeader } = relay;
  const api = relay.api ?? group.defaults?.api;
  const headers = mergeHeaders(group.defaults?.headers, relay.headers);
  const compat = mergeCompat(group.defaults?.compat, relay.compat);
  const models = modelMode(group) === 'inherit' ? undefined : group.models?.map(({ rank, label, ...model }) => {
    const result = applyLine(model, model.type ?? 'chat', relay);
    if ((!model.type || model.type === 'chat') && model.api && relay.api) result.api = relay.api;
    return result;
  });
  function overrides<T extends Fields>(kind: Kind, map?: Record<string, T>) {
    return map && Object.fromEntries(Object.entries(map).map(([id, patch]) => [id, applyLine(patch, kind, relay)]));
  }
  return {
    ...(group.providerName && { name: group.providerName }),
    baseUrl, apiKey, authHeader, api, headers, compat, models,
    modelOverrides: overrides('chat', group.modelOverrides),
    imageModelOverrides: overrides('image', group.imageModelOverrides),
    classifierModelOverrides: overrides('classifier', group.classifierModelOverrides),
  };
}

// A provider ID can occur only once in models.json. No selection means all current relays.
export function planNativeExport(config: RelayConfig, selected?: ReadonlyMap<string, string>) {
  const { providers } = validateConfig(config);
  const entries: [string, ReturnType<typeof nativeProvider>][] = [];
  const warnings = {
    noCurrent: [] as string[], multiple: [] as string[], enable: [] as string[],
    dormant: [] as string[], metadata: [] as string[], catalog: [] as string[],
    replace: [] as string[], mapping: [] as string[], inheritedApi: [] as string[], overrides: [] as string[],
  };
  for (const [provider, group] of Object.entries(providers)) {
    if (selected && !selected.has(provider)) continue;
    const id = selected ? selected.get(provider) : group.current;
    if (!selected && !id) {
      warnings.noCurrent.push(provider);
      continue;
    }
    const relay = group.relays.find(r => r.id === id);
    if (!relay) throw new Error('Invalid relay selection');
    const output = nativeProvider(group, relay);
    entries.push([provider, output]);
    if (group.relays.length > 1) warnings.multiple.push(provider);
    if (relay.disabled) warnings.enable.push(provider);
    if (modelMode(group) === 'replace') warnings.replace.push(provider);
    if (group.models && !output.models) warnings.dormant.push(provider);
    if (output.models && group.models?.some(m => m.rank !== undefined || m.label !== undefined)) warnings.metadata.push(provider);
    if (!output.models || output.models.some(m => !m.api && (!output.api || m.type === 'image' || m.type === 'classifier'))) {
      warnings.catalog.push(provider);
    }
    if (Object.keys(relay.modelMap ?? {}).length) warnings.mapping.push(provider);
    if (output.api) warnings.inheritedApi.push(provider);
    if (group.modelOverrides || group.imageModelOverrides || group.classifierModelOverrides) warnings.overrides.push(provider);
  }
  if (selected && entries.length !== selected.size) throw new Error('Invalid provider selection');
  return { document: { providers: Object.fromEntries(entries) }, warnings };
}

export class LiveConfigPath extends Error {}

export async function writeNativeExport(filename: string, document: ReturnType<typeof planNativeExport>['document']) {
  const path = resolve(filename);
  const dir = await realpath(dirname(path));
  // Exclusive creation alone would still install a live file if it did not yet exist.
  if (/^(models|auth|settings|relay-profiles|relay-diagnostics)\.json[. ]*$/i.test(basename(path))) {
    const agent = await stat(agentDir()).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
    const target = await stat(dir);
    if (agent && agent.dev === target.dev && agent.ino === target.ino) throw new LiveConfigPath();
  }
  await writeFile(join(dir, basename(path)), `${JSON.stringify(document, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
}
