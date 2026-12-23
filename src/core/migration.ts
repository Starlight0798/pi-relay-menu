import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { ProviderModelConfig } from '@earendil-works/pi-coding-agent';
import { composeCatalog } from './catalog.ts';
import type { ProviderProfiles, RelayConfig } from './types.ts';
import { checkUrl, isObject, upgradeDraft, validateConfig } from './validation.ts';

const overrideKeys = ['modelOverrides', 'imageModelOverrides', 'classifierModelOverrides'] as const;
const providerKeys = new Set(['name', 'apiKey', 'api', 'baseUrl', 'headers', 'authHeader', 'compat', 'models', ...overrideKeys]);

type Reason = 'invalid' | 'unsupported' | 'oauth' | 'command' | 'key' | 'url' | 'modelUrl' | 'noModels' | 'noApi' |
  'headerConflict' | 'duplicateField' | 'conflict' | 'unchanged' | 'higherAuth' | 'extension' | 'unverified';
export type MigrationChecks = {
  // The live registry may already contain every model from the source file.
  baseline: (provider: string) => ProviderModelConfig[];
  higherAuth: (provider: string) => boolean;
  registered: (provider: string) => boolean;
  verify?: (provider: string, group: ProviderProfiles) => void;
};
export class InvalidModelsFile extends Error {}

// JSON.parse silently takes the last duplicate. Track object keys (including escaped
// spellings) so one ambiguous provider cannot shadow credentials or block its peers.
function parseSource(text: string) {
  try {
    const root: unknown = JSON.parse(text);
    if (!isObject(root) || !isObject(root.providers) ||
        Object.keys(root).some(k => k !== 'providers' && k !== '$schema') ||
        (root.$schema !== undefined && typeof root.$schema !== 'string')) throw new InvalidModelsFile();
    const duplicates = new Set<string>();
    const scopes: Set<string>[] = [];
    let provider = '';
    for (const [token] of text.matchAll(/"(?:[^"\\]|\\.)*"(?:\s*:)?|[{}]/g)) {
      if (token === '{') scopes.push(new Set());
      if (token === '}') scopes.pop();
      if (!token.endsWith(':')) continue;
      const key: string = JSON.parse(token.slice(0, -1));
      if (scopes.length === 2) provider = key;
      const keys = scopes.at(-1)!;
      if (keys.has(key)) {
        if (scopes.length === 1) throw new InvalidModelsFile();
        duplicates.add(provider);
      }
      keys.add(key);
    }
    return { providers: root.providers, duplicates };
  } catch {
    // Syntax errors may quote the input, including credentials.
    throw new InvalidModelsFile();
  }
}

function command(value: unknown) {
  return typeof value === 'string' && value.trimStart().startsWith('!');
}

function commandHeaders(value: unknown) {
  return isObject(value) && isObject(value.headers) && Object.values(value.headers).some(command);
}

function convert(provider: string, block: unknown): ProviderProfiles | Reason {
  if (!provider.trim() || provider in Object.prototype || !isObject(block)) return 'invalid';
  if ('oauth' in block) return 'oauth';
  if (Object.keys(block).some(key => !providerKeys.has(key))) return 'unsupported';
  const { name, apiKey, baseUrl, api, compat, models, ...site } = block;
  if (command(apiKey) || commandHeaders(block)) return 'command';
  if (typeof apiKey !== 'string' || !apiKey.trim()) return 'key';
  if (typeof baseUrl !== 'string') return 'url';
  try { checkUrl(baseUrl); } catch { return 'url'; }
  if (models !== undefined && !Array.isArray(models)) return 'invalid';
  const definitions = [];
  for (const model of models ?? []) {
    if (!isObject(model)) return 'invalid';
    if (commandHeaders(model)) return 'command';
    const { baseUrl: endpoint, ...definition } = model;
    if (endpoint !== undefined && endpoint !== baseUrl) return 'modelUrl';
    definitions.push(definition);
  }
  const overrides: Record<string, unknown> = {};
  for (const key of overrideKeys) {
    if (!(key in block)) continue;
    const map = block[key];
    if (!isObject(map)) return 'invalid';
    if (Object.values(map).some(commandHeaders)) return 'command';
    overrides[key] = map;
    delete site[key];
  }
  // Pi's provider api/compat are defaults, not relay-level overrides: a model's
  // explicit settings must still win. Keep site credentials off shared defaults.
  const id = randomUUID();
  const defaults = { ...(api !== undefined && { api }), ...(compat !== undefined && { compat }) };
  const group = {
    current: id, relays: [{ id, name: name === undefined ? provider : name, baseUrl, apiKey, ...site }],
    ...(name !== undefined && { providerName: name }),
    ...(Object.keys(defaults).length && { defaults }),
    modelMode: 'merge', ...(definitions.length && { models: definitions }), ...overrides,
  };
  try {
    return validateConfig({ version: 2, providers: { [provider]: group } }).providers[provider];
  } catch { return 'invalid'; }
}

function verifyCatalog(group: ProviderProfiles, baseline: ProviderModelConfig[]): Reason | undefined {
  if (!baseline.length && !group.models?.length) return 'noModels';
  const relay = group.relays[0];
  const chat = baseline.filter(m => !m.type || m.type === 'chat');
  // Native provider.api is a default for definitions only. A Relay default
  // would also change built-ins. Pin it to definitions if that would matter.
  const api = group.defaults?.api;
  if (api && (chat.some(m => m.api !== api) || (!chat.length && !group.models?.some(m => !m.type || m.type === 'chat')))) {
    for (const m of group.models ?? []) if (!m.type || m.type === 'chat') m.api ??= api;
    if (group.defaults?.compat) delete group.defaults.api;
    else delete group.defaults;
  }
  // Exercise the same typed merge and API inference used by registration, but
  // against a clean registry that cannot supply models from the source file.
  try {
    const catalog = composeCatalog(baseline, group, { ...relay, headers: undefined });
    const chatCompat = Object.keys(group.defaults?.compat ?? {}).some(k => k !== 'imageInput' && k !== 'sendImageOptInHeader');
    if (chatCompat && !catalog.some(m => !m.type || m.type === 'chat')) return 'unsupported';
    // Pi lets model headers override provider headers; Relay gives the site
    // priority. Never silently replace a model's credentials during migration.
    if (relay.headers) {
      const site = new Map(Object.entries(relay.headers).map(([k, v]) => [k.toLowerCase(), v]));
      for (const model of catalog) for (const [key, value] of Object.entries(model.headers ?? {})) {
        const header = site.get(key.toLowerCase());
        if (header !== undefined && header !== value) return 'headerConflict';
      }
    }
  } catch { return 'noApi'; }
}

function sameProfile(local: ProviderProfiles, candidate: ProviderProfiles) {
  const { current, previous, relays, ...shared } = local;
  const { current: selected, relays: [target], ...incoming } = candidate;
  return isDeepStrictEqual(shared, incoming) && relays.some(({ id, lastUsed, favorite, note, ...relay }) =>
    isDeepStrictEqual({ ...relay, id: selected }, target));
}

export function planMigration(config: RelayConfig, text: string, checks: MigrationChecks) {
  const { providers, duplicates } = parseSource(text);
  const next = structuredClone(config);
  const added: string[] = [];
  const skipped: { provider: string; reason: Reason }[] = [];
  function add(provider: string, block: unknown): Reason | undefined {
    if (duplicates.has(provider)) return 'duplicateField';
    const group = convert(provider, block);
    if (typeof group === 'string') return group;
    const local = config.providers[provider];
    try {
      const reason = verifyCatalog(group, checks.baseline(provider));
      if (reason) return reason;
      if (local) return sameProfile(local, group) ? 'unchanged' : 'conflict';
      if (checks.higherAuth(provider)) return 'higherAuth';
      if (checks.registered(provider)) return 'extension';
      checks.verify?.(provider, group);
    } catch { return 'unverified'; }
    next.providers[provider] = group;
    added.push(provider);
  }
  for (const [provider, block] of Object.entries(providers)) {
    const reason = add(provider, block);
    if (reason) skipped.push({ provider, reason });
  }
  if (added.length) upgradeDraft(next);
  return { next, added, skipped };
}
