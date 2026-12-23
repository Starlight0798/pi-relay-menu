import { writeFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import type { ProviderProfiles, Relay, RelayConfig } from './types.ts';
import { checkUrl, upgradeDraft, validateConfig } from './validation.ts';
import { transferText as t } from '../i18n/transfer.ts';

type Fields = Record<string, unknown>;
const object = (value: unknown): value is Fields => !!value && typeof value === 'object' && !Array.isArray(value);

// Number outer keys before JSON.parse so repeated standalone provider blocks survive.
// Consume entire string tokens: commas, braces and escaped quotes in values are data.
function parseEntries(text: string): [string, unknown][] {
  let source = text.trim().replace(/,$/, '');
  if (source.startsWith('"')) source = `{${source}}`;
  const names: string[] = [];
  const scopes: Set<string>[] = [];
  const json = source.replace(/"(?:[^"\\]|\\.)*"(?:\s*:)?|[{}]|,(?=\s*[}\]])/g, token => {
    if (token === ',') return '';
    if (token === '{') scopes.push(new Set());
    if (token === '}') scopes.pop();
    if (!token.endsWith(':')) return token;
    const name: string = JSON.parse(token.slice(0, -1));
    if (scopes.length === 1) return `"${names.push(name) - 1}":`;
    const scope = scopes.at(-1)!;
    if (scope.has(name) || name === '__proto__') throw new Error(t.duplicateField);
    scope.add(name);
    return token;
  });
  const parsed: unknown = JSON.parse(json);
  if (!object(parsed) || !names.length) throw new Error(t.objectRequired);
  return names.map((name, index) => [name, parsed[index]]);
}

function readSource(text: string) {
  try {
    const entries = parseEntries(text);
    const root = Object.fromEntries(entries);
    if (!Object.hasOwn(root, 'providers')) return { blocks: entries };
    if (entries.length !== Object.keys(root).length || !object(root.providers) || root.redacted) throw new Error();
    const blocks = Object.entries(root.providers);
    if ('version' in root || blocks.some(([, group]) => object(group) && 'relays' in group)) {
      return { native: restoreConfig(root) };
    }
    return { blocks };
  } catch {
    // SyntaxError may include a fragment of the key. Never propagate parser/validator text.
    throw new Error(t.invalidSource);
  }
}

// Pi resolves commands and environment templates later, when a provider is used.
function literal(value: unknown): value is string {
  if (typeof value !== 'string' || !value.trim()) return false;
  return !/^!|\$[A-Za-z_{]|^[A-Z_][A-Z0-9_]*_(?:KEY|TOKEN|SECRET|PASSWORD)$/.test(value.trim());
}

function literalHeaders(headers: unknown) {
  return headers === undefined || (object(headers) && Object.values(headers).every(literal));
}

function sharedFields({ current, previous, relays, ...fields }: ProviderProfiles) {
  return fields;
}

export function restoreConfig(value: unknown, localBackup = false): RelayConfig {
  const config = validateConfig(value);
  // Only the agent's own backups may refer to local environment credentials.
  // An arbitrary imported file could otherwise direct them to a different host.
  if (localBackup && config.version === 2) return config;
  if (!Object.values(config.providers).every(group => {
    const models = [...(group.models ?? []), ...Object.values(group.modelOverrides ?? {}),
      ...Object.values(group.imageModelOverrides ?? {}), ...Object.values(group.classifierModelOverrides ?? {})];
    return models.every(m => literalHeaders((m as Fields).headers)) && literalHeaders(group.defaults?.headers) &&
      group.relays.every(r => literal(r.apiKey) && literalHeaders(r.headers));
  })) {
    throw new Error(t.unsafeBackup);
  }
  return config;
}

function unique(seed: string, used: string[]) {
  const taken = new Set(used);
  let result = seed;
  for (let i = 2; taken.has(result); i++) result = `${seed}-${i}`;
  return result;
}

function sameEndpoint(a: Relay, b: Relay) {
  return a.baseUrl === b.baseUrl && a.apiKey === b.apiKey && a.api === b.api && a.authHeader === b.authHeader &&
    isDeepStrictEqual(a.headers, b.headers) && isDeepStrictEqual(a.compat, b.compat) && isDeepStrictEqual(a.modelMap, b.modelMap);
}

export async function planImport(config: RelayConfig, text: string, missingUrl: (provider: string) => Promise<string | undefined>) {
  const source = readSource(text);
  const next = structuredClone(config);
  const counts = { added: 0, duplicates: 0, conflicts: 0, skipped: 0 };
  const conflicts: {provider:string; relay:Relay}[] = [];
  const providerConflicts: string[] = [];
  let newProfiles = 0;
  let customModels = false;
  let unsupported = false;

  function add(provider: string, relay: Relay) {
    const relays = next.providers[provider]?.relays ?? [];
    if (relays.some(r => sameEndpoint(r, relay))) counts.duplicates++;
    else if (relays.some(r => r.id === relay.id || r.name === relay.name)) {
      counts.conflicts++;
      conflicts.push({provider, relay});
    }
    else {
      (next.providers[provider] ??= { relays: [] }).relays.push(relay);
      counts.added++;
    }
  }

  if (source.native) {
    if (source.native.version !== next.version) {
      upgradeDraft(next);
      upgradeDraft(source.native);
    }
    for (const [provider, group] of Object.entries(source.native.providers)) {
      const local = next.providers[provider];
      const shared = sharedFields(group);
      // Renaming a relay cannot resolve inherited headers or a different model catalog.
      if (local && !isDeepStrictEqual(sharedFields(local), shared)) {
        providerConflicts.push(provider);
        counts.conflicts += group.relays.length;
        continue;
      }
      if (!local && Object.keys(shared).length) {
        next.providers[provider] = { ...shared, relays: [] };
        newProfiles++;
      }
      for (const relay of group.relays) add(provider, relay);
    }
  } else {
    for (const [provider, block] of source.blocks) {
      if (!object(block) || !provider.trim() || provider in Object.prototype || /[\x00-\x1f\x7f-\x9f]/.test(provider)) {
        counts.skipped++;
        continue;
      }
      const { apiKey, api, headers, compat, name } = block;
      customModels ||= ['models', 'modelOverrides', 'imageModelOverrides', 'classifierModelOverrides'].some(k => k in block);
      unsupported ||= 'authHeader' in block || 'oauth' in block;
      if (!literal(apiKey) || 'oauth' in block || !literalHeaders(headers)) {
        counts.skipped++;
        continue;
      }
      const baseUrl = block.baseUrl === undefined ? await missingUrl(provider) : block.baseUrl;
      if (typeof baseUrl !== 'string') {
        counts.skipped++;
        continue;
      }
      try {
        const host = checkUrl(baseUrl).hostname;
        const existing = next.providers[provider]?.relays ?? [];
        const id = unique(host.replace(/[^a-z0-9]+/gi, '-') || 'relay', existing.map(r => r.id));
        const relay = {
          id, name: name === undefined ? unique(host, existing.map(r => r.name)) : name, baseUrl, apiKey,
          ...(api !== undefined && { api }),
          ...(headers !== undefined && { headers }),
          ...(compat !== undefined && { compat }),
        };
        const validated = validateConfig({ version: 1, providers: { [provider]: { relays: [relay] } } });
        add(provider, validated.providers[provider].relays[0]);
      } catch {
        counts.skipped++;
      }
    }
  }
  return { next: validateConfig(next), counts, conflicts, providerConflicts, newProfiles, customModels, unsupported };
}

export function subset(config: RelayConfig, selected: Set<Relay>): RelayConfig {
  const result: RelayConfig = { version: config.version, providers: {} };
  for (const [provider, group] of Object.entries(config.providers)) {
    const relays = group.relays.filter(r => selected.has(r));
    if (!relays.length) continue;
    result.providers[provider] = { ...sharedFields(group), relays };
    if (relays.some(r => r.id === group.current)) result.providers[provider].current = group.current;
  }
  return result;
}

export async function writeExport(filename: string, config: RelayConfig, redacted: boolean) {
  validateConfig(config);
  // Allowlist only public summary fields; URLs can contain tokens even in the path.
  const output = redacted ? {
    version: config.version, redacted: true,
    providers: Object.fromEntries(Object.entries(config.providers).map(([provider, group]) => [provider, {
      relays: group.relays.map(r => ({ name: r.name, baseUrl: checkUrl(r.baseUrl).origin })),
    }])),
  } : config;
  await writeFile(filename, `${JSON.stringify(output, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
}
