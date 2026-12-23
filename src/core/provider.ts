import type { ProviderProfiles, Relay } from './types.ts';
import { isObject, nestedCompat } from './validation.ts';

export function mergeCompat(base: Relay['compat'], patch: Relay['compat']) {
  if (!patch) return base;
  const merged = { ...base, ...patch };
  for (const key of nestedCompat) {
    const original = base?.[key], override = patch[key];
    if (isObject(original) && isObject(override)) merged[key] = { ...original, ...override };
  }
  return merged;
}

function mergeHeaders(base: Relay['headers'], patch: Relay['headers']) {
  if (!base || !patch) return patch ?? base;
  const names = new Set(Object.keys(patch).map(k => k.toLowerCase()));
  return { ...Object.fromEntries(Object.entries(base).filter(([k]) => !names.has(k.toLowerCase()))), ...patch };
}

// Resolve for a session or a probe only. Never write inherited fields into individual lines.
export function resolveRelay(group: ProviderProfiles, relay: Relay) {
  const { defaults, models } = group;
  const catalog = models?.map(model => ({
    ...model,
    name: model.name ?? model.id,
    api: relay.api ?? model.api ?? defaults?.api,
    reasoning: model.reasoning ?? false,
    input: model.input ?? ['text' as const],
    contextWindow: model.contextWindow ?? 128000,
    maxTokens: model.maxTokens ?? 16384,
    cost: model.cost ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    compat: mergeCompat(mergeCompat(defaults?.compat, model.compat), relay.compat),
  }));
  return {
    ...relay, catalog,
    api: relay.api ?? defaults?.api,
    headers: mergeHeaders(defaults?.headers, relay.headers),
    compat: mergeCompat(defaults?.compat, relay.compat),
  };
}

export type ResolvedRelay = ReturnType<typeof resolveRelay>;
