import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { isDeepStrictEqual as equal } from 'node:util';
import { coreText as t } from '../i18n/core.ts';
import { profileText } from '../i18n/profiles.ts';
import { fmt, setLanguage } from '../i18n/index.ts';
import { upgradeDraft, validateConfig } from './validation.ts';
import type { Relay, RelayConfig, Commit, ProviderProfiles } from './types.ts';
import { loadConfig, transact } from './storage.ts';
import { resolveRelay, type ResolvedRelay } from './provider.ts';
import { nativeHeaderGuard, needsBaseline, registration, withBaseline } from './registration.ts';

export type Runtime = {
  pi: ExtensionAPI;
  active: Map<string, ResolvedRelay>;
  previous: Map<string, ResolvedRelay>;
  settings?: RelayConfig['settings'];
  startupGuard?: Awaited<ReturnType<typeof nativeHeaderGuard>>;
};

// Keep a session snapshot so a second Pi instance cannot silently retarget /relay last.
function rememberPrevious(runtime: Runtime, provider: string, group?: ProviderProfiles) {
  const prior = group?.previous && resolved(group,group.previous);
  if (prior) runtime.previous.set(provider,prior);
  else runtime.previous.delete(provider);
}

function resolved(group: ProviderProfiles | undefined, id = group?.current) {
  const relay = group?.relays.find(r => r.id === id);
  return group && relay ? resolveRelay(group, relay) : undefined;
}
function needsCatalog(relay: Relay) {
  return !!relay.api || Object.keys(relay.compat ?? {}).length > 0;
}

function registerRelay({ pi, active }: Runtime, provider: string, relay: ResolvedRelay, group: ProviderProfiles,
  ctx?: ExtensionContext, initial?: ExtensionContext['modelRegistry']) {
  // Pi retains absent registration fields. Remove our previous overlay before reading
  // the baseline so neither headers nor copied model capabilities leak across sites.
  const previous = active.get(provider);
  const oldConfig = previous && ctx?.modelRegistry.getRegisteredProviderConfig(provider);
  if (previous) pi.unregisterProvider(provider);
  try {
    pi.registerProvider(provider, registration(initial ?? ctx?.modelRegistry, provider, group, relay));
    active.set(provider, relay);
  } catch (error) {
    if (oldConfig) pi.registerProvider(provider, oldConfig);
    throw error;
  }
}

export function status(runtime: Runtime, ctx: ExtensionContext, model = ctx.model) {
  const relay = model && runtime.active.get(model.provider);
  const text = relay && model?.baseUrl === relay.baseUrl && !runtime.settings?.hideStatus
    ? `${t.statusRelay}${/^http:/i.test(relay.baseUrl) ? t.httpWarning : ''}${relay.name}` : undefined;
  const alias = model && relay?.modelMap && Object.hasOwn(relay.modelMap, model.id) && relay.modelMap[model.id];
  ctx.ui.setStatus('pi-relay-menu', text && alias ? `${text} · ${alias}` : text);
}

export class Cancelled extends Error {}

function definitions(group?: ProviderProfiles) {
  if (!group) return;
  const {current, previous, relays, ...fields} = group;
  return fields;
}
// Only follow explicit selections and edits affecting this session. Another process's
// current selection must not redirect this session when we save an unrelated field.
function changes(runtime: Runtime, base: RelayConfig, next: RelayConfig) {
  const plan = new Map<string, ResolvedRelay | undefined>();
  for (const p of new Set([...Object.keys(base.providers), ...Object.keys(next.providers)])) {
    const before = base.providers[p], after = next.providers[p];
    const active = runtime.active.get(p);
    const selected = resolved(after);
    const previous = resolved(before,after?.current);
    const switching = selected && (before?.current !== after.current || selected.lastUsed !== previous?.lastUsed);
    if (switching) plan.set(p,selected);
    else if (active) {
      const old = resolved(before,active.id);
      const edited = resolved(after,active.id);
      if (!equal(old,edited) || !equal(definitions(before), definitions(after)) || (before?.current === active.id && !after?.current)) {
        if (old && (active.baseUrl !== old.baseUrl || active.apiKey !== old.apiKey)) throw new Error(`${p}${t.changedElsewhere}`);
        plan.set(p, edited?.disabled || (before?.current === active.id && !after?.current) ? undefined : edited);
      }
    }
  }
  return plan;
}

export function hasHigherPriorityAuth(ctx: ExtensionContext, provider: string) {
  const source = ctx.modelRegistry.getProviderAuthStatus?.(provider)?.source;
  return source === 'runtime' || source === 'stored';
}
async function applyPlan(runtime: Runtime, ctx: ExtensionContext, plan: Map<string, ResolvedRelay | undefined>, base: RelayConfig, next: RelayConfig) {
  const {pi,active} = runtime;
  const model = ctx.model;
  const undo: Array<() => void> = [];
  const rollback = async () => {
    const failures: unknown[] = [];
    for (const restore of undo.reverse()) {
      try { restore(); } catch (error) { failures.push(error); }
    }
    if (model && plan.has(model.provider)) {
      try { if (!await pi.setModel(model)) failures.push(model.id); } catch (error) { failures.push(error); }
    }
    if (failures.length) throw new AggregateError(failures,t.rollbackFailed);
  };
  try {
    for (const [p,relay] of plan) {
      const previous = active.get(p);
      const snapshot = previous && ctx.modelRegistry.getRegisteredProviderConfig(p);
      undo.push(() => {
        pi.unregisterProvider(p);
        active.delete(p);
        if (previous && snapshot) { pi.registerProvider(p, snapshot); active.set(p, previous); }
        else if (previous) registerRelay(runtime,p,previous,base.providers[p],ctx);
      });
      if (relay) registerRelay(runtime,p,relay,next.providers[p],ctx);
      else { pi.unregisterProvider(p); active.delete(p); }
    }
    if (model && plan.has(model.provider) && (plan.get(model.provider) || base.providers[model.provider]?.modelMode)) {
      const refreshed = ctx.modelRegistry.find(model.provider,model.id);
      if (!refreshed || (plan.get(model.provider) && refreshed.baseUrl !== plan.get(model.provider)?.baseUrl) || !await pi.setModel(refreshed)) {
        throw new Error(fmt(t.refreshModelFailed, model.provider, model.id));
      }
    }
    return rollback;
  } catch (error) {
    await rollback();
    throw error;
  }
}

export function makeCommit(runtime:Runtime, ctx:ExtensionContext, base:RelayConfig, onSaved?:(saved:RelayConfig)=>void):Commit {
  return async (next, reason) => {
    if (reason !== 'restore' && Object.values(next.providers).some(g => g.relays.some(r => r.apiKey.startsWith('$')))) upgradeDraft(next);
    next = validateConfig(next);
    const plan = reason === 'restore' ? new Map([...new Set([...runtime.active.keys(), ...Object.keys(next.providers)])].map(p=> {
      const g=next.providers[p];
      return [p,resolved(g)] as const;
    })) : changes(runtime,base,next);
    const current = ctx.model;
    if (current && plan.has(current.provider) && reason !== 'restore' && !next.providers[current.provider]?.modelMode) {
      const catalog = plan.get(current.provider)?.catalog;
      if ((catalog && !catalog.some(m => (!m.type || m.type === 'chat') && m.id === current.id)) || (!catalog && runtime.active.get(current.provider)?.catalog)) {
        throw new Error(t.removeCurrentModel);
      }
    }
    const guard = plan.size ? await nativeHeaderGuard() : undefined;
    for (const [provider,relay] of plan) {
      // The registry can still hold headers after models.json was moved on disk.
      if (relay) runtime.startupGuard?.(provider, relay);
      if (relay) guard?.(provider, relay);
      if (relay && hasHigherPriorityAuth(ctx,provider)) throw new Error(`${provider}${t.higherPriorityCredentials}`);
    }
    const insecure = new Set<string>();
    const sharedHeaders = new Set<string>();
    for (const [p,group] of Object.entries(next.providers)) {
      const models = [...(group.models ?? []), ...Object.values(group.modelOverrides ?? {}),
        ...Object.values(group.imageModelOverrides ?? {}), ...Object.values(group.classifierModelOverrides ?? {})];
      const hasModelHeaders = models.some(m => Object.keys(m.headers ?? {}).length);
      for (const r of group.relays) {
        const old = base.providers[p]?.relays.find(b => b.id === r.id);
        if (hasModelHeaders && old?.baseUrl !== r.baseUrl) sharedHeaders.add(`${p} → ${new URL(r.baseUrl).origin}`);
        if (/^http:/i.test(r.baseUrl) && (old?.baseUrl !== r.baseUrl || old.apiKey !== r.apiKey || plan.get(p)?.id === r.id)) insecure.add(r.baseUrl);
      }
    }
    if (reason !== 'migration' && sharedHeaders.size && !await ctx.ui.confirm(profileText.headersWarning, [...sharedHeaders].join('\n'))) throw new Cancelled();
    if (reason !== 'migration' && insecure.size && !await ctx.ui.confirm(t.httpPlaintextTitle, fmt(t.httpPlaintextPrompt, [...insecure].join('\n')))) throw new Cancelled();
    if (!ctx.isIdle()) throw new Error(t.requestRunning);
    const saved = await transact(base,next,reason,async merged => {
      for (const [p,r] of plan) {
        if (!equal(definitions(next.providers[p]), definitions(merged.providers[p]))) throw new Error(`${p} ${t.relayChangedElsewhere}`);
        if (r && next.providers[p].current === r.id) {
          const desired = next.providers[p], actual = merged.providers[p];
          if (actual?.current !== r.id || actual.previous !== desired.previous ||
              (desired.previous && !equal(resolved(actual,desired.previous),resolved(desired,desired.previous)))) {
            throw new Error(`${p} ${t.relayChangedElsewhere}`);
          }
        }
        if (r && !equal(resolved(merged.providers[p],r.id),r)) throw new Error(`${p} ${t.relayChangedElsewhere}`);
      }
      return applyPlan(runtime,ctx,plan,base,merged);
    });
    for (const p of new Set([...runtime.previous.keys(), ...plan.keys()])) {
      const group = saved.providers[p];
      if (!group?.previous || reason === 'restore' ||
          (plan.has(p) && plan.get(p)?.id === group.current)) rememberPrevious(runtime,p,group);
    }
    runtime.settings = saved.settings;
    onSaved?.(saved);
    status(runtime,ctx);
  };
}

export async function initialize(pi: ExtensionAPI): Promise<Runtime> {
  const runtime: Runtime = {pi,active:new Map(),previous:new Map()};
  pi.on('before_provider_request', ({payload}, {model}) => {
    if (!model || !payload || typeof payload !== 'object' || !('model' in payload)) return;
    const relay = runtime.active.get(model.provider);
    if (relay?.modelMap && model.baseUrl === relay.baseUrl && payload.model === model.id && Object.hasOwn(relay.modelMap,model.id)) {
      return {...payload,model:relay.modelMap[model.id]};
    }
  });
  const errors:string[]=[];
  let groups: RelayConfig['providers'] = {};
  try {
    const config = await loadConfig(setLanguage);
    runtime.settings=config.settings;
    groups = config.providers;
    const guard = await nativeHeaderGuard();
    runtime.startupGuard = guard;
    const start = (registry?: ExtensionContext['modelRegistry']) => {
      for (const [p,g] of Object.entries(groups)) {
        rememberPrevious(runtime,p,g);
        try {
          const r = resolved(g);
          if (!r) continue;
          guard(p,r);
          registerRelay(runtime,p,r,g,undefined,needsBaseline(g) ? registry : undefined);
        } catch { errors.push(`${p}${t.registerFailed}`); }
      }
    };
    if (Object.values(groups).some(g => g.current && needsBaseline(g) && g.modelMode !== 'replace')) await withBaseline(start);
    else start();
  } catch (e) { errors.push(fmt(t.configReadFailed, (e as Error).message)); }
  pi.on('session_start', (_,ctx) => {
    for (const error of errors) ctx.ui.notify(error,'error');
    for (const [p,r] of runtime.active) {
      if (hasHigherPriorityAuth(ctx,p)) {
        pi.unregisterProvider(p);
        runtime.active.delete(p);
        ctx.ui.notify(`${p}${t.higherPriorityCredentialsSession}`,'error');
        continue;
      }
      if (r.catalog || !needsCatalog(r) || needsBaseline(groups[p])) continue;
      try { registerRelay(runtime,p,r,groups[p],ctx); } catch {
        pi.unregisterProvider(p);
        runtime.active.delete(p);
        ctx.ui.notify(`${p}${t.advancedConfigFailed}`, 'error');
      }
    }
    status(runtime,ctx);
  });
  pi.on('model_select', ({model},ctx)=>status(runtime,ctx,model));
  return runtime;
}
