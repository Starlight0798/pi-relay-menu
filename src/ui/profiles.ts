import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import type { Relay, RelayConfig, Commit } from '../core/types.ts';
import { resolveRelay } from '../core/provider.ts';
import { selectRelay } from '../core/selection.ts';
import { validateOverrides } from '../core/validation.ts';
import { fmt } from '../i18n/index.ts';
import { profileText as t } from '../i18n/profiles.ts';
import { close, type Navigation } from './navigation.ts';
import type { HomeActions } from './picker.ts';

export type Menu = { ctx: ExtensionContext; config: RelayConfig; active: Map<string, Relay>; previous?: ReadonlyMap<string, Relay>; commit: Commit; nav?: Navigation; home?: HomeActions; snapshot?: () => RelayConfig };
export type Choice = { provider: string; relay: Relay };

export function label({provider,relay:r}:Choice, active:Map<string,Relay>, availability?:string) {
  const flags = [active.get(provider)?.id === r.id && '✓', r.favorite && '★', r.disabled && t.disabled, /^http:/i.test(r.baseUrl) && '⚠ HTTP'].filter(Boolean);
  return [...flags, r.name, availability && `· ${availability}`, `(${r.baseUrl})`, r.note].filter(Boolean).join(' ');
}

export async function choose(m:Menu, title:string, only?:string) {
  const choices = Object.entries(m.config.providers).filter(([p])=>!only || p===only)
    .flatMap(([provider,g])=>g.relays.map(relay=>({provider,relay})));
  if (!choices.length) { m.ctx.ui.notify(t.noRelays, 'warning'); return; }
  const labels = choices.map((c,i)=>`${i+1}. ${c.provider} / ${label(c,m.active)}`);
  const answer = await m.ctx.ui.select(title,labels);
  return answer && choices[labels.indexOf(answer)] || undefined;
}

export async function activate(m:Menu, {provider,relay}:Choice) {
  const {config,commit,ctx}=m;
  if (relay.disabled) throw new Error(t.enableFirst);
  selectRelay(config.providers[provider],relay,m.active.get(provider));
  await commit(config);
  close(m);
  ctx.ui.notify(fmt(t.switched,provider,relay.name),'info');
}

export async function advanced({ctx,config,commit}:Menu, {provider,relay}:Choice) {
  // Fields are local overrides; never copy inherited values into a profile.
  const action = await ctx.ui.select(fmt(t.overrides, relay.name), ["User-Agent", "headers", "compat"]);
  if (!action) return;
  const field = action === "compat" ? "compat" : "headers";
  if (action === "User-Agent") {
    const headers = { ...relay.headers };
    const key = Object.keys(headers).find((k) => k.toLowerCase() === "user-agent") ?? "User-Agent";
    const ua = (await ctx.ui.editor(t.userAgent, headers[key] ?? ""))?.trim();
    if (ua === undefined) return;
    if (ua) headers[key] = ua;
    else delete headers[key];
    relay.headers = headers;
  } else {
    const text = await ctx.ui.editor(fmt(t.overrideEditor, relay.name, field), JSON.stringify(relay[field] ?? {}, null, 2));
    if (text === undefined) return;
    try {
      relay[field] = JSON.parse(text);
    } catch {
      throw new Error(fmt(t.invalidJson, field));
    }
  }
  validateOverrides(relay);
  if (!Object.keys(relay[field] ?? {}).length) delete relay[field];
  if (!(await ctx.ui.confirm(t.saveAdvanced, fmt(t.overrideDetails, provider, relay.name, action)))) return;
  await commit(config);
  ctx.ui.notify(fmt(t.savedOverride, relay.name, action), 'info');
}

export async function mapModel({ctx,config,commit}:Menu, {provider,relay}:Choice) {
  const group = config.providers[provider];
  const resolved = resolveRelay(group, relay);
  const catalog = resolved.catalog?.filter(m => !m.type || m.type === 'chat') ?? [
    ...ctx.modelRegistry.getAll().filter(m => m.provider === provider).map(m => ({id:m.id, api:resolved.api ?? m.api})),
    ...(group.modelMode === 'merge' ? group.models ?? [] : []).filter(m => !m.type || m.type === 'chat')
      .map(m => ({id:m.id, api:relay.api ?? m.api ?? group.defaults?.api})),
  ];
  if (catalog.some(m => m.api?.startsWith('google-'))) {
    ctx.ui.notify(t.googleWarning,'warning');
  }
  const map = new Map(Object.entries(relay.modelMap ?? {}));
  const ids = new Set(map.keys()); // Include stale mappings so they can still be removed.
  if (ctx.model?.provider === provider) ids.add(ctx.model.id);
  for (const model of catalog) ids.add(model.id);
  if (!ids.size) return ctx.ui.notify(fmt(t.noModels, provider), "warning");
  const models = Array.from(ids, (id) => map.has(id) ? `${id} → ${map.get(id)}` : id);
  const choice = await ctx.ui.select(fmt(t.chooseModel, relay.name), models);
  if (!choice) return;
  const id = [...ids][models.indexOf(choice)];
  const target = (await ctx.ui.input(fmt(map.has(id) ? t.editTargetModel : t.targetModel, relay.name, id), map.get(id)))?.trim();
  if (target === undefined) return;
  if (!target || target === id) {
    if (!map.has(id) || !(await ctx.ui.confirm(t.deleteMapping, fmt(t.restoreModel, id)))) return;
    map.delete(id);
  } else {
    map.set(id, target);
  }
  if (map.size) relay.modelMap = Object.fromEntries(map);
  else delete relay.modelMap;
  await commit(config);
  ctx.ui.notify(fmt(t.mapped, relay.name, id, map.get(id) ?? id), 'info');
}
