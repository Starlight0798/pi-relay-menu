import type { ProviderProfiles, Relay } from './types.ts';
import { composeCatalog, mergeCompat, mergeHeaders, modelMode } from './catalog.ts';

export { mergeCompat };

// Resolve for a session or a probe only. Never write inherited fields into individual lines.
export function resolveRelay(group: ProviderProfiles, relay: Relay) {
  const { defaults } = group;
  // A replacement is self-contained, including for v1 startup before a registry exists.
  const catalog = modelMode(group) === 'replace' ? composeCatalog([], group, relay) : undefined;
  return {
    ...relay, catalog,
    api: relay.api ?? defaults?.api,
    headers: mergeHeaders(defaults?.headers, relay.headers),
    compat: mergeCompat(defaults?.compat, relay.compat),
  };
}

export type ResolvedRelay = ReturnType<typeof resolveRelay>;
