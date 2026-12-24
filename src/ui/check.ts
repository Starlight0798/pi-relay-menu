import { isDeepStrictEqual as equal } from 'node:util';
import { resolveRelay } from '../core/provider.ts';
import { hasHigherPriorityAuth } from '../core/runtime.ts';
import type { ProviderProfiles, Relay } from '../core/types.ts';
import { checkUrl } from '../core/validation.ts';
import { checkText as t } from '../i18n/check.ts';
import { fmt } from '../i18n/index.ts';
import { menuText as menu } from '../i18n/menu.ts';
import { nativeText as native } from '../i18n/native.ts';
import { inspect, safeLabel } from './inspect.ts';
import { add, edit, manage } from './manage.ts';
import { mapModel, type Menu } from './profiles.ts';

type Action = 'edit' | 'map' | 'manage' | 'inspect' | 'add';
type Line = { id: string; label: string };
type Finding = {
  provider: string;
  text: string;
  actions: Action[];
  relayId?: string;
  peer?: Line;
  help?: string;
};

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
  const findings: Finding[] = [];
  let count = 0;
  for (const [provider,group] of providers) {
    const endpoints = new Map<string, { line: Line; settings: ReturnType<typeof settings> }[]>();
    const name = safeLabel(provider);
    const models = new Set(group.modelMode === 'inherit' ? [] : group.models?.filter(m => !m.type || m.type === 'chat').map(m => m.id));
    const unmapped = new Set(models);
    const auth = group.relays.length && authFinding(m.ctx,provider);
    if (auth) findings.push({ provider, text:`${name} · ${auth}`, actions:['inspect'], help:t.authHelp });
    for (const relay of group.relays) {
      const label = `#${++count} ${safeLabel(relay.name)}${relay.disabled ? t.disabled : ''}`;
      const report = (message: string, primary: 'edit' | 'map' | 'manage', peer?: Line) => findings.push({
        provider, relayId:relay.id, text:`${name} / ${label} · ${message}`, peer,
        actions:primary === 'manage' ? ['manage','edit','inspect'] : [primary,'inspect','manage'],
      });
      let url: URL | undefined;
      try { url = checkUrl(relay.baseUrl); } catch { report(t.invalid,'edit'); }
      if (url) {
        if (url.protocol === 'http:') report(t.http,'edit');
        const endpoint = url.href.replace(/\/$/,'');
        const variants = endpoints.get(endpoint) ?? [];
        const effective = settings(group,relay);
        const match = variants.find(v => equal(v.settings,effective))?.line;
        if (match) report(fmt(t.duplicate,match.label),'manage',match);
        else {
          const peer = variants[0]?.line;
          if (peer) report(fmt(t.variant,peer.label),'manage',peer);
          variants.push({ line:{id:relay.id,label}, settings:effective });
          endpoints.set(endpoint,variants);
        }
      }

      const targets = new Map<string,string[]>();
      for (const [source,target] of Object.entries(relay.modelMap ?? {})) {
        unmapped.delete(source);
        if (group.models && (!group.modelMode || group.modelMode === 'replace') && !models.has(source)) report(fmt(t.stale,safeLabel(source)),'map');
        const sources = targets.get(target) ?? [];
        sources.push(source);
        targets.set(target,sources);
      }
      for (const [target,sources] of targets) {
        if (sources.length > 1) report(fmt(t.target,sources.map(safeLabel).join(', '),safeLabel(target)),'map');
      }
    }
    if (models.size && !group.relays.some(r => !r.disabled)) {
      findings.push({ provider, text:`${name} · ${fmt(t.inactive,[...models].map(safeLabel).join(', '))}`,
        actions:group.relays.length ? ['manage','inspect','add'] : ['add'] });
    } else if (unmapped.size) {
      findings.push({ provider, text:`${name} · ${fmt(t.unmapped,[...unmapped].map(safeLabel).join(', '))}`, actions:['map','inspect'] });
    }
  }
  const title = fmt(t.title,providers.length,count,findings.length);
  if (!findings.length) {
    await m.ctx.ui.select(title,[providers.length ? t.clean : t.empty]);
    return;
  }
  const rows = findings.map((f,i) => `${i+1}. ${f.text}`);
  const selected = await m.ctx.ui.select(`${title}\n${t.hint}`,rows);
  const finding = selected && findings[rows.indexOf(selected)];
  if (finding) await jump(m,finding);
}

// These are dialogs within the check page, not looping child screens. Returning
// hands control back to screen(), which rebuilds findings from the saved snapshot.
async function jump(m: Menu, {provider,text,actions,relayId,peer,help}: Finding) {
  const {ui} = m.ctx;
  const labels = { edit:menu.edit, map:menu.map, manage:menu.actions, inspect:native.inspect, add:menu.add };
  const options = actions.map(action => labels[action]);
  if (peer) options.push(`${native.inspect} · ${peer.label}`);
  const selected = await ui.select(`${text}\n${help ?? t.help}`,options);
  if (!selected) return;
  const index = options.indexOf(selected);
  const inspectPeer = peer && index === actions.length;
  const action = inspectPeer ? 'inspect' : actions[index];
  if (!action) return;
  if (action === 'add') return add(m,provider);

  const relays = m.config.providers[provider]?.relays ?? [];
  if (inspectPeer) relayId = peer.id;
  if (!relayId && relays.length === 1) relayId = relays[0].id;
  if (!relayId && relays.length > 1) {
    const rows = relays.map((r,i) => `${i+1}. ${safeLabel(r.name)}${r.disabled ? t.disabled : ''}`);
    const line = await ui.select(fmt(t.choose,safeLabel(provider)),rows);
    if (!line) return;
    relayId = relays[rows.indexOf(line)]?.id;
  }
  const relay = relays.find(r => r.id === relayId);
  if (!relay) return ui.notify(t.missing,'warning');
  if (action === 'inspect') return inspect(m.ctx,m.config,{provider,relayId:relay.id});
  await {edit, map:mapModel, manage}[action](m,{provider,relay});
}
