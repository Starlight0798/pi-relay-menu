import { isDeepStrictEqual as equal } from 'node:util';
import { resolveRelay } from '../core/provider.ts';
import { hasHigherPriorityAuth } from '../core/runtime.ts';
import type { ProviderProfiles, Relay } from '../core/types.ts';
import { checkUrl } from '../core/validation.ts';
import { checkText as t } from '../i18n/check.ts';
import { fmt } from '../i18n/index.ts';
import type { Menu } from './profiles.ts';

// Compare effective request settings in memory only, never format them for display.
function settings(group: ProviderProfiles, relay: Relay) {
  const { apiKey, authHeader, headers, api, compat, catalog, modelMap } = resolveRelay(group,relay);
  return {
    apiKey, authHeader, modelMap: modelMap ?? {}, models: catalog ?? { api, compat: compat ?? {} },
    headers: Object.fromEntries(Object.entries(headers ?? {}).map(([k,v]) => [k.toLowerCase(),v])),
  };
}

function authFinding(ctx: Menu['ctx'], provider: string) {
  try {
    if (!ctx.modelRegistry?.getProviderAuthStatus) return t.unavailable;
    return hasHigherPriorityAuth(ctx,provider) ? t.auth : undefined;
  } catch { return t.unavailable; }
}

export async function check(m: Menu) {
  const providers = Object.entries(m.config.providers);
  const rows: string[] = [];
  let count = 0;
  for (const [provider,group] of providers) {
    const endpoints = new Map<string, { label: string; settings: ReturnType<typeof settings> }[]>();
    const models = new Set(group.modelMode === 'inherit' ? [] : group.models?.filter(m => !m.type || m.type === 'chat').map(m => m.id));
    const unmapped = new Set(models);
    const auth = group.relays.length && authFinding(m.ctx,provider);
    if (auth) rows.push(`${provider} · ${auth}`);
    for (const relay of group.relays) {
      const label = `#${++count} ${relay.name}${relay.disabled ? t.disabled : ''}`;
      const report = (message: string) => rows.push(`${provider} / ${label} · ${message}`);
      let url: URL | undefined;
      try { url = checkUrl(relay.baseUrl); } catch { report(t.invalid); }
      if (url) {
        if (url.protocol === 'http:') report(t.http);
        const endpoint = url.href.replace(/\/$/,'');
        const variants = endpoints.get(endpoint) ?? [];
        const effective = settings(group,relay);
        const match = variants.find(v => equal(v.settings,effective));
        if (match) report(fmt(t.duplicate,match.label));
        else {
          if (variants.length) report(fmt(t.variant,variants[0].label));
          variants.push({ label, settings:effective });
          endpoints.set(endpoint,variants);
        }
      }

      const targets = new Map<string,string[]>();
      for (const [source,target] of Object.entries(relay.modelMap ?? {})) {
        unmapped.delete(source);
        if (group.models && (!group.modelMode || group.modelMode === 'replace') && !models.has(source)) report(fmt(t.stale,source));
        const sources = targets.get(target) ?? [];
        sources.push(source);
        targets.set(target,sources);
      }
      for (const [target,sources] of targets) {
        if (sources.length > 1) report(fmt(t.target,sources.join(', '),target));
      }
    }
    if (models.size && !group.relays.some(r => !r.disabled)) {
      rows.push(`${provider} · ${fmt(t.inactive,[...models].join(', '))}`);
    } else if (unmapped.size) {
      rows.push(`${provider} · ${fmt(t.unmapped,[...unmapped].join(', '))}`);
    }
  }
  const title = fmt(t.title,providers.length,count,rows.length);
  await m.ctx.ui.select(title,rows.length ? rows : [providers.length ? t.clean : t.empty]);
}
