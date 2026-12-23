import type { ProviderProfiles, Relay } from './types.ts';
import { isDeepStrictEqual as equal } from 'node:util';
import { resolveRelay, type ResolvedRelay } from './provider.ts';

// Ignore presentation-only edits (name, favorite, note) and recency.
export function sameRoute(a: Relay, b: ResolvedRelay) {
  const route = ({id, baseUrl, apiKey, authHeader, api, headers, compat, modelMap, catalog}: Relay & Partial<ResolvedRelay>) =>
    ({id, baseUrl, apiKey, authHeader, api, headers, compat, modelMap, catalog});
  return equal(route(a), route(b));
}

// lastUsed is for sorting, not history. A different Pi process may own the
// persisted selection, so record the line actually being left in this session.
export function selectRelay(group: ProviderProfiles, relay: Relay, active: Relay | undefined, now = Date.now()) {
  if (active?.id !== relay.id || group.current !== relay.id) {
    const prior = group.relays.find(r => r.id === active?.id && !r.disabled);
    if (active && prior && prior.id !== relay.id && sameRoute(active,resolveRelay(group,prior))) {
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
