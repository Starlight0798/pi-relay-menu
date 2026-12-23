import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { isDeepStrictEqual as equal } from 'node:util';
import { coreText as t } from '../i18n/core.ts';
import { fmt, setLanguage } from '../i18n/index.ts';
import { validateConfig } from './validation.ts';
import type { Relay, RelayConfig, Commit, ProviderProfiles } from './types.ts';
import { loadConfig, transact } from './storage.ts';
import { mergeCompat, resolveRelay, type ResolvedRelay } from './provider.ts';

export type Runtime = {
  pi: ExtensionAPI;
  active: Map<string, ResolvedRelay>;
  previous: Map<string, ResolvedRelay>;
  settings?: RelayConfig['settings'];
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

function relayModels(registry: ExtensionContext["modelRegistry"], provider: string, relay: Relay) {
  const chat = registry.getModelsOfType("chat", provider).filter((m) => m.api !== "pi-virtual");
  if (!chat.length) throw new Error(fmt(t.noChatModels, provider));
  // Supplying models replaces the whole catalog. Preserve all model types and metadata.
  return [
    ...chat.map((model) => ({
      ...model, baseUrl: relay.baseUrl, api: relay.api || model.api,
      compat: mergeCompat(model.compat, relay.compat),
    })),
    ...registry.getModelsOfType("image", provider).map((model) => ({ ...model, baseUrl: relay.baseUrl })),
    ...registry.getModelsOfType("classifier", provider).map((model) => ({ ...model, baseUrl: relay.baseUrl })),
  ];
}

function registerRelay({ pi, active }: Runtime, provider: string, relay: ResolvedRelay, ctx?: ExtensionContext) {
  // Pi retains absent registration fields. Remove our previous overlay before reading
  // the baseline so neither headers nor copied model capabilities leak across sites.
  const previous = active.get(provider);
  const oldConfig = previous && ctx?.modelRegistry.getRegisteredProviderConfig(provider);
  if (previous) pi.unregisterProvider(provider);
  try {
    const models = relay.catalog ?? (ctx && needsCatalog(relay) ? relayModels(ctx.modelRegistry, provider, relay) : undefined);
    pi.registerProvider(provider, {
      baseUrl: relay.baseUrl, apiKey: relay.apiKey, headers: relay.headers, models,
    });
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
      if (!equal(old,edited) || (before?.current === active.id && !after?.current)) {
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
async function applyPlan(runtime: Runtime, ctx: ExtensionContext, plan: Map<string, ResolvedRelay | undefined>) {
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
        else if (previous) registerRelay(runtime,p,previous,ctx);
      });
      if (relay) registerRelay(runtime,p,relay,ctx);
      else { pi.unregisterProvider(p); active.delete(p); }
    }
    if (model && plan.has(model.provider) && plan.get(model.provider)) {
      const refreshed = ctx.modelRegistry.find(model.provider,model.id);
      if (!refreshed || refreshed.baseUrl !== plan.get(model.provider)?.baseUrl || !await pi.setModel(refreshed)) {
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
    validateConfig(next);
    const plan = reason === 'restore' ? new Map([...new Set([...runtime.active.keys(), ...Object.keys(next.providers)])].map(p=> {
      const g=next.providers[p];
      return [p,resolved(g)] as const;
    })) : changes(runtime,base,next);
    const current = ctx.model;
    if (current && plan.has(current.provider)) {
      const catalog = plan.get(current.provider)?.catalog;
      if ((catalog && !catalog.some(m => m.id === current.id)) || (!catalog && runtime.active.get(current.provider)?.catalog)) {
        throw new Error(t.removeCurrentModel);
      }
    }
    for (const [provider,relay] of plan) {
      if (relay && hasHigherPriorityAuth(ctx,provider)) throw new Error(`${provider}${t.higherPriorityCredentials}`);
    }
    const insecure = new Set<string>();
    for (const [p,group] of Object.entries(next.providers)) {
      for (const r of group.relays) {
        const old = base.providers[p]?.relays.find(b => b.id === r.id);
        if (/^http:/i.test(r.baseUrl) && (old?.baseUrl !== r.baseUrl || old.apiKey !== r.apiKey || plan.get(p)?.id === r.id)) insecure.add(r.baseUrl);
      }
    }
    if (insecure.size && !await ctx.ui.confirm(t.httpPlaintextTitle, fmt(t.httpPlaintextPrompt, [...insecure].join('\n')))) throw new Cancelled();
    if (!ctx.isIdle()) throw new Error(t.requestRunning);
    const saved = await transact(base,next,reason,async merged => {
      for (const [p,r] of plan) {
        if (r && next.providers[p].current === r.id) {
          const desired = next.providers[p], actual = merged.providers[p];
          if (actual?.current !== r.id || actual.previous !== desired.previous ||
              (desired.previous && !equal(resolved(actual,desired.previous),resolved(desired,desired.previous)))) {
            throw new Error(`${p} ${t.relayChangedElsewhere}`);
          }
        }
        if (r && !equal(resolved(merged.providers[p],r.id),r)) throw new Error(`${p} ${t.relayChangedElsewhere}`);
      }
      return applyPlan(runtime,ctx,plan);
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
  try {
    const config = await loadConfig(setLanguage);
    runtime.settings=config.settings;
    for (const [p,g] of Object.entries(config.providers)) {
      rememberPrevious(runtime,p,g);
      const r = resolved(g);
      if (r) {
        try { registerRelay(runtime,p,r); } catch { errors.push(`${p}${t.registerFailed}`); }
      }
    }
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
      if (r.catalog || !needsCatalog(r)) continue;
      try { registerRelay(runtime,p,r,ctx); } catch {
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
