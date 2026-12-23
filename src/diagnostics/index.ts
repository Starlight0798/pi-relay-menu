import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { RelayConfig } from "../core/types.ts";
import { composeCatalog, mergeHeaders } from '../core/catalog.ts';
import { diagnosticText as t } from '../i18n/diagnostics.ts';
import { fmt } from '../i18n/index.ts';
import { saveResults, targets } from "./cache.ts";
import { modes, outcomes, prepare, probe } from "./probes.ts";
import type { Mode, Model, Result, Target } from "./probes.ts";

export { latencyLabels } from "./cache.ts";

function display(value: string) {
  return value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ");
}

function label({ provider, relay }: Target) {
  return `${display(provider)} / ${display(relay.name)}`;
}

async function scope(ctx: ExtensionContext, available: Target[]) {
  if (available.length < 2) return available;
  const names = available.map((target, i) => `${i + 1}. ${label(target)}`);
  for (;;) {
    const all = fmt(t.all, names.length);
    const batch = t.batch;
    const choice = await ctx.ui.select(t.scope, [all, batch, ...names]);
    if (choice === all) return available;
    if (choice !== batch) return available.filter((_, i) => names[i] === choice);
    const selected = await batchScope(ctx, names, available);
    if (selected?.length) return selected;
  }
}

async function batchScope(ctx: ExtensionContext, names: string[], available: Target[]) {
  const checked = new Set<number>();
  while (true) {
    const items = names.map((name, i) => `${checked.has(i) ? "✓" : "○"} ${name}`);
    const done = fmt(t.done, checked.size);
    const item = await ctx.ui.select(t.selectRelays, [done, ...items]);
    if (!item) return [];
    if (item === done) return available.filter((_, i) => checked.has(i));
    const index = items.indexOf(item);
    if (index < 0) return [];
    if (!checked.delete(index)) checked.add(index);
  }
}

function probeModels(ctx: ExtensionContext, config: RelayConfig, provider: string, relay: Target['relay']) {
  const group = config.providers[provider];
  if (relay.catalog) return relay.catalog.filter(m => !m.type || m.type === 'chat');
  const base = ctx.modelRegistry.getModelsOfType('chat', provider).filter(m => m.api !== 'pi-virtual');
  // Never copy resolved registry headers into a probe. Only use the chosen line and local settings.
  const chat = group.modelMode === 'merge' ? group.models?.filter(m => !m.type || m.type === 'chat') : undefined;
  const raw = group.relays.find(r => r.id === relay.id)!;
  return composeCatalog(base.map(({headers, ...m}) => m), {...group, models:chat}, raw);
}
async function chooseModels(ctx: ExtensionContext, config: RelayConfig, selected: Target[], mode: Mode) {
  const models = new Map<string, Model>();
  for (const { provider, relay } of selected) {
    if (mode === "network" || (mode === "auth" && relay.api) || models.has(provider)) continue;
    const group = config.providers[provider];
    const chat: Model[] = probeModels(ctx, config, provider, relay).flatMap(({id, api}) => api ? [{id, api}] : []);
    const current = ctx.model;
    if (!group.models && current?.provider === provider && current.api !== 'pi-virtual' && !chat.some(m => m.id === current.id)) chat.unshift(current);
    if (!chat.length) continue;
    const candidates = mode === "auth" ? [...new Map(chat.map(m => [m.api, m])).values()] : chat;
    let model = candidates[0];
    if (candidates.length > 1) {
      const labels = candidates.map(m => display(mode === "auth" ? m.api : `${m.id} (${m.api})`));
      const choice = await ctx.ui.select(fmt(mode === "auth" ? t.chooseApi : t.chooseModel, display(provider)), labels);
      if (!choice) return;
      model = candidates[labels.indexOf(choice)];
      if (!model) return;
    }
    models.set(provider, model);
  }
  return models;
}

export async function diagnostics(ctx: ExtensionContext, config: RelayConfig, provider?: string, relayId?: string): Promise<void> {
  const available = targets(config).filter(target => (provider === undefined || target.provider === provider) &&
    (relayId === undefined || target.relay.id === relayId));
  if (!available.length) return ctx.ui.notify(t.noRelays, "warning");
  const options = { network: t.networkOption, auth: t.authOption, model: t.modelOption };
  const choice = await ctx.ui.select(t.manual, Object.values(options));
  const mode = (Object.keys(options) as Mode[]).find(key => options[key] === choice);
  if (!mode) return;
  const selected = await scope(ctx, available);
  if (!selected.length) return;
  const models = await chooseModels(ctx, config, selected, mode);
  if (!models) return;
  const plans = selected.map(target => {
    const model = models.get(target.provider);
    const custom = mode === 'model' && model && probeModels(ctx,config,target.provider,target.relay).find(m => m.id === model.id);
    const relay = custom ? { ...target.relay, api: custom.api, compat: custom.compat,
      headers: mergeHeaders(target.relay.headers, custom.headers) } : target.relay;
    return { target, plan: prepare(relay, mode, model) };
  });
  const requests = plans.filter(({ plan }) => plan.request);
  if (requests.length) {
    const details = requests.map(({ target, plan }) =>
      `${label(target)} → ${plan.origin} · ${plan.api}${plan.model ? ` · ${display(plan.model)}` : ""}`).join("\n");
    const http = requests.some(({ plan }) => plan.origin.startsWith("http:"));
    const warning = http ? t.httpWarning : "";
    if (!await ctx.ui.confirm(fmt(t.confirmKeys, requests.length),
      `${warning}${details}\n${t.privacy}`)) return;
    if (mode === "model" && !await ctx.ui.confirm(t.confirmCost,
      `${fmt(t.cost, requests.length)}\n${details}`)) return;
  }

  const results = new Map<Target, Result>();
  const lines: string[] = [];
  for (const { target, plan } of plans) {
    const details: string[] = [];
    const result = await probe(plan, config.settings?.timeoutMs, details);
    results.set(target, result);
    if (mode === "network" && plan.origin.startsWith("http:")) details.push(t.plainHttp);
    const text = result.outcome === "ok" ? `${t.ok} ${result.ms}ms` : outcomes[result.outcome];
    lines.push(fmt(t.result, label(target), text) + (details.length ? fmt(t.details, details.join(" · ")) : ""));
  }
  const hint = mode === "auth" ? t.authHint : "";
  ctx.ui.notify(`${fmt(t.summary, modes[mode])}${hint}\n${lines.join("\n")}`,
    [...results.values()].every(r => r.outcome === "ok") ? "info" : "warning");
  try {
    await saveResults(config, results);
  } catch {
    ctx.ui.notify(t.cacheWriteFailed, "warning");
  }
}
