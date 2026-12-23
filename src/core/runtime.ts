import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { isDeepStrictEqual as equal } from 'node:util';
import { validateConfig } from './validation.ts';
import type { Relay, RelayConfig, Commit, ProviderProfiles } from './types.ts';
import { loadConfig, transact } from './storage.ts';
import { mergeCompat, resolveRelay, type ResolvedRelay } from './provider.ts';

export type Runtime = { pi: ExtensionAPI; active: Map<string, ResolvedRelay>; settings?: RelayConfig['settings'] };

function resolved(group: ProviderProfiles | undefined, id = group?.current) {
  const relay = group?.relays.find(r => r.id === id);
  return group && relay ? resolveRelay(group, relay) : undefined;
}
function needsCatalog(relay: Relay) {
  return !!relay.api || Object.keys(relay.compat ?? {}).length > 0;
}

function relayModels(registry: ExtensionContext["modelRegistry"], provider: string, relay: Relay) {
  const chat = registry.getModelsOfType("chat", provider).filter((m) => m.api !== "pi-virtual");
  if (!chat.length) throw new Error(`${provider} 没有可应用 compat 或 api 的聊天模型`);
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
    ? `Relay: ${/^http:/i.test(relay.baseUrl) ? '⚠ HTTP · ' : ''}${relay.name}` : undefined;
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
        if (old && (active.baseUrl !== old.baseUrl || active.apiKey !== old.apiKey)) throw new Error(`${p} 的地址或凭据在别处更改过，请先重新选择线路`);
        plan.set(p, edited?.disabled || (before?.current === active.id && !after?.current) ? undefined : edited);
      }
    }
  }
  return plan;
}

function hasHigherPriorityAuth(ctx: ExtensionContext, provider: string) {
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
    if (failures.length) throw new AggregateError(failures,'撤销切换失败，请立即 /reload 并检查当前线路');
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
        throw new Error(`无法刷新 ${model.provider}/${model.id}`);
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
        throw new Error('操作将移除当前模型定义，请先用 /model 切换到其他 Provider');
      }
    }
    for (const [provider,relay] of plan) {
      if (relay && hasHigherPriorityAuth(ctx,provider)) throw new Error(`${provider} 存在优先级更高的 Pi 凭据（--api-key 或 auth.json），请先处理凭据冲突`);
    }
    const insecure = new Set<string>();
    for (const [p,group] of Object.entries(next.providers)) {
      for (const r of group.relays) {
        const old = base.providers[p]?.relays.find(b => b.id === r.id);
        if (/^http:/i.test(r.baseUrl) && (old?.baseUrl !== r.baseUrl || old.apiKey !== r.apiKey || plan.get(p)?.id === r.id)) insecure.add(r.baseUrl);
      }
    }
    if (insecure.size && !await ctx.ui.confirm('HTTP 明文传输', `使用这些线路时 Key 及对话内容可能被截获，继续？\n${[...insecure].join('\n')}`)) throw new Cancelled();
    if (!ctx.isIdle()) throw new Error('有请求正在运行，请稍后再试');
    const saved = await transact(base,next,reason,async merged => {
      for (const [p,r] of plan) {
        if (r && !equal(resolved(merged.providers[p],r.id),r)) throw new Error(`${p} 线路已在别处更改，请重新选择`);
      }
      return applyPlan(runtime,ctx,plan);
    });
    runtime.settings = saved.settings;
    onSaved?.(saved);
    status(runtime,ctx);
  };
}

export async function initialize(pi: ExtensionAPI): Promise<Runtime> {
  const runtime: Runtime = {pi,active:new Map()};
  pi.on('before_provider_request', ({payload}, {model}) => {
    if (!model || !payload || typeof payload !== 'object' || !('model' in payload)) return;
    const relay = runtime.active.get(model.provider);
    if (relay?.modelMap && model.baseUrl === relay.baseUrl && payload.model === model.id && Object.hasOwn(relay.modelMap,model.id)) {
      return {...payload,model:relay.modelMap[model.id]};
    }
  });
  const errors:string[]=[];
  try {
    const config = await loadConfig();
    runtime.settings=config.settings;
    for (const [p,g] of Object.entries(config.providers)) {
      const r = resolved(g);
      if (r) {
        try { registerRelay(runtime,p,r); } catch { errors.push(`${p} 注册失败`); }
      }
    }
  } catch (e) { errors.push(`配置读取失败：${(e as Error).message}`); }
  pi.on('session_start', (_,ctx) => {
    for (const error of errors) ctx.ui.notify(error,'error');
    for (const [p,r] of runtime.active) {
      if (hasHigherPriorityAuth(ctx,p)) {
        pi.unregisterProvider(p);
        runtime.active.delete(p);
        ctx.ui.notify(`${p} 存在优先级更高的 Pi 凭据，已取消线路覆盖，请检查 --api-key 或 auth.json`,'error');
        continue;
      }
      if (r.catalog || !needsCatalog(r)) continue;
      try { registerRelay(runtime,p,r,ctx); } catch {
        pi.unregisterProvider(p);
        runtime.active.delete(p);
        ctx.ui.notify(`${p}：无法应用高级配置，已取消线路覆盖，请检查协议与模型`, 'error');
      }
    }
    status(runtime,ctx);
  });
  pi.on('model_select', ({model},ctx)=>status(runtime,ctx,model));
  return runtime;
}
