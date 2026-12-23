import type { ExtensionContext, ProviderModelConfig } from '@earendil-works/pi-coding-agent';
import { coreText as t } from '../i18n/core.ts';
import { fmt } from '../i18n/index.ts';
import type { ResolvedRelay } from './provider.ts';
import type { CustomModel, ProviderProfiles, Relay } from './types.ts';
import { isObject, nestedCompat } from './validation.ts';

type CatalogModel = ProviderModelConfig & { compat?: Relay['compat'] };

export function modelMode(group: ProviderProfiles) {
  // validateConfig makes the v2 implicit merge explicit; unversioned groups are legacy.
  return group.modelMode ?? (group.models?.length ? 'replace' : 'inherit');
}

export function mergeCompat(base: Relay['compat'], patch: Relay['compat']) {
  if (!patch) return base;
  const merged = { ...base, ...patch };
  for (const key of nestedCompat) {
    const original = base?.[key], override = patch[key];
    if (isObject(original) && isObject(override)) merged[key] = { ...original, ...override };
  }
  return merged;
}

export function mergeHeaders(base: Relay['headers'], patch: Relay['headers']) {
  if (!base || !patch) return patch ?? base;
  const names = new Set(Object.keys(patch).map(k => k.toLowerCase()));
  return { ...Object.fromEntries(Object.entries(base).filter(([k]) => !names.has(k.toLowerCase()))), ...patch };
}

function classifierCompat(compat: Relay['compat']) {
  if (!compat) return;
  const entries = Object.entries(compat).filter(([k]) => k === 'imageInput' || k === 'sendImageOptInHeader');
  return entries.length ? Object.fromEntries(entries) : undefined;
}

function key(model: CustomModel | ProviderModelConfig) {
  return `${model.type ?? 'chat'}:${model.id}`;
}

// A models entry replaces a definition, unlike an override which patches its fields.
function define(model: CustomModel, api: string | undefined): CatalogModel {
  if (!api) throw new Error(t.invalidModelFields);
  const shared = {
    name: model.name ?? model.id, api, input: model.input ?? ['text' as const],
    cost: model.cost ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  };
  if (model.type === 'image') return { ...model, ...shared, output: model.output ?? ['image'] };
  if (model.type === 'classifier') return { ...model, ...shared };
  return { ...model, ...shared, reasoning: model.reasoning ?? false,
    contextWindow: model.contextWindow ?? 128000, maxTokens: model.maxTokens ?? 16384 };
}

function mergeLimits(base: ProviderModelConfig['inputLimits'], patch: ProviderModelConfig['inputLimits']) {
  const limits = { ...base, ...patch };
  if (patch?.images) {
    limits.images = { ...base?.images, ...patch.images };
    if (patch.images.resize) limits.images.resize = { ...base?.images?.resize, ...patch.images.resize };
  }
  return limits;
}

function applyOverrides(model: ProviderModelConfig, group: ProviderProfiles, relay: Relay, custom: boolean): CatalogModel {
  const { defaults } = group;
  const map = model.type === 'image' ? group.imageModelOverrides : model.type === 'classifier'
    ? group.classifierModelOverrides : group.modelOverrides;
  const patch = map && Object.hasOwn(map, model.id) ? map[model.id] : undefined;
  const result = { ...model, ...patch, baseUrl: relay.baseUrl } as CatalogModel;
  if (patch?.cost) result.cost = { ...model.cost, ...patch.cost };
  if (patch?.inputLimits) result.inputLimits = mergeLimits(model.inputLimits, patch.inputLimits);
  const headers = mergeHeaders(model.headers, patch?.headers);
  if (headers) result.headers = mergeHeaders(headers, relay.headers);
  if (model.type === 'image') return result;

  const classifier = model.type === 'classifier';
  const parent = classifier ? classifierCompat(defaults?.compat) : defaults?.compat;
  const line = classifier ? classifierCompat(relay.compat) : relay.compat;
  const base = custom ? mergeCompat(parent, model.compat) : mergeCompat(model.compat, parent);
  const compat = mergeCompat(mergeCompat(base, patch && 'compat' in patch ? patch.compat : undefined), line);
  if (compat) result.compat = compat;
  if (classifier || result.type === 'classifier' || result.type === 'image') return result;

  result.api = relay.api ?? (custom ? model.api : defaults?.api ?? model.api);
  const chat = group.modelOverrides?.[model.id];
  if (!chat) return result;
  if (chat.thinkingLevelMap) result.thinkingLevelMap = { ...model.thinkingLevelMap, ...chat.thinkingLevelMap };
  if (chat.promptCache) result.promptCache = { ...model.promptCache, ...chat.promptCache };
  if (chat.samplingParams) result.samplingParams = { ...model.samplingParams, ...chat.samplingParams };
  if (chat.samplingParamsByThinkingLevel) {
    const levels = { ...model.samplingParamsByThinkingLevel };
    for (const level of Object.keys(chat.samplingParamsByThinkingLevel) as (keyof typeof levels)[]) {
      levels[level] = { ...levels[level], ...chat.samplingParamsByThinkingLevel[level] };
    }
    result.samplingParamsByThinkingLevel = levels;
  }
  return result;
}

export function composeCatalog(baseline: ProviderModelConfig[], group: ProviderProfiles, relay: Relay) {
  const entries = new Map(baseline.map(m => [key(m), m]));
  const custom = new Set<string>();
  if (modelMode(group) !== 'inherit') for (const model of group.models ?? []) {
    const id = key(model);
    const chat = !model.type || model.type === 'chat';
    let api = model.api ?? (chat ? group.defaults?.api : undefined) ?? entries.get(id)?.api;
    if (chat && !api) {
      const candidates = [...entries.values()].filter(m => !m.type || m.type === 'chat');
      api = relay.api ?? candidates.find(m => m.api === 'openai-completions')?.api ?? candidates[0]?.api;
    }
    entries.set(id, define(model, api));
    custom.add(id);
  }
  return Array.from(entries, ([id, m]) => applyOverrides(m, group, relay, custom.has(id)));
}

// Call only after unregistering the previous overlay. Supplying models replaces ALL types in Pi.
export function buildCatalog(registry: ExtensionContext['modelRegistry'], provider: string,
  group: ProviderProfiles, relay: ResolvedRelay): ProviderModelConfig[] | undefined {
  if (modelMode(group) === 'replace') return relay.catalog;
  const chatOverrides = relay.api || Object.keys(relay.compat ?? {}).some(k => k !== 'imageInput' && k !== 'sendImageOptInHeader');
  if (!chatOverrides && !classifierCompat(relay.compat) && !(modelMode(group) === 'merge' && group.models?.length) &&
      ![group.modelOverrides, group.imageModelOverrides, group.classifierModelOverrides].some(m => m && Object.keys(m).length)) return;
  const baseline = [
    ...registry.getModelsOfType('chat', provider), ...registry.getModelsOfType('image', provider),
    ...registry.getModelsOfType('classifier', provider),
  ].filter(m => m.api !== 'pi-virtual');
  const raw = group.relays.find(r => r.id === relay.id) ?? relay;
  const models = composeCatalog(baseline, group, raw);
  if (chatOverrides && !models.some(m => !m.type || m.type === 'chat')) throw new Error(fmt(t.noChatModels, provider));
  return models.length ? models : undefined;
}
