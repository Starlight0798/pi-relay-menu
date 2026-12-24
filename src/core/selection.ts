import type { ProviderProfiles, Relay, RelayConfig } from './types.ts';
import { isDeepStrictEqual as equal } from 'node:util';
import { resolveRelay, type ResolvedRelay } from './provider.ts';

// Merge/inherit catalogs are built against Pi only at registration time. Keep
// their inputs in the session snapshot, not in the persisted relay.
export function resolved(group: ProviderProfiles | undefined, id = group?.current) {
  const relay = group?.relays.find(r => r.id === id);
  if (!group || !relay) return;
  const route = resolveRelay(group,relay);
  const { modelOverrides, imageModelOverrides, classifierModelOverrides } = group;
  const models = group.modelMode === 'merge' ? group.models : undefined;
  const modelSettings = !route.catalog && (models || modelOverrides || imageModelOverrides || classifierModelOverrides)
    ? { models, modelOverrides, imageModelOverrides, classifierModelOverrides } : undefined;
  return { ...route, modelSettings };
}

export function routeDraft(config: RelayConfig, provider: string, native: boolean) {
  const next = structuredClone(config);
  const group = next.providers[provider];
  if (native && group) {
    delete group.current;
    delete group.previous;
  }
  return next;
}

// Ignore presentation-only edits (name, favorite, note) and recency.
export function sameRoute(a: Relay, b: ResolvedRelay) {
  const route = ({id, baseUrl, apiKey, authHeader, api, headers, compat, modelMap, catalog}: Relay & Partial<ResolvedRelay>) =>
    ({id, baseUrl, apiKey, authHeader, api, headers, compat, modelMap, catalog});
  return equal(route(a), route(b)) && (!('modelSettings' in b) ||
    equal('modelSettings' in a ? a.modelSettings : undefined, b.modelSettings));
}

// lastUsed is for sorting, not history. A different Pi process may own the
// persisted selection, so record the line actually being left in this session.
export function selectRelay(group: ProviderProfiles, relay: Relay, active: Relay | undefined, now = Date.now()) {
  if (active?.id !== relay.id || group.current !== relay.id) {
    const prior = group.relays.find(r => r.id === active?.id && !r.disabled);
    if (active && prior && prior.id !== relay.id && sameRoute(active,resolved(group,prior.id)!)) {
      group.previous = prior.id;
    } else delete group.previous;
  }
  group.current = relay.id;
  relay.lastUsed = Math.max(now, (relay.lastUsed ?? 0) + 1);
}

export function forgetRelay(group: ProviderProfiles, id: string) {
  if (group.current === id) delete group.current;
  if (!group.current || group.previous === id) delete group.previous;
}
