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

export function nextStep(outcome: Result['outcome']) {
  if (outcome === 'url' || outcome === 'redirect') return t.nextUrl;
  if (outcome === 'credentials') return t.nextCredentials;
  if (outcome === 'api') return t.nextApi;
  if (outcome === 'client') return t.nextClient;
  if (outcome === 'server') return t.nextServer;
  if (outcome === 'large') return t.nextLarge;
  if (outcome === 'invalid') return t.nextInvalid;
  if (outcome === 'missing' || outcome === 'list' || outcome === 'model') return t.nextMissing;
  if (outcome === 'limited') return t.nextLimited;
  if (outcome === 'timeout') return t.nextTimeout;
  if (outcome === 'tls') return t.nextTls;
  if (outcome === 'denied') return t.nextDenied;
  return t.nextNetwork;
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

export type Failure = {
  provider: string; id: string; outcome: Result['outcome']; summary: string; hint: string;
};

export async function diagnostics(ctx: ExtensionContext, config: RelayConfig, provider?: string, relayId?: string,
  exact?: Model): Promise<Failure[] | undefined> {
  const available = targets(config).filter(target => (provider === undefined || target.provider === provider) &&
    (relayId === undefined || target.relay.id === relayId));
  if (!available.length) { ctx.ui.notify(t.noRelays, "warning"); return; }
  const options = { network: t.networkOption, auth: t.authOption, model: t.modelOption };
  const choice = exact ? t.modelOption : await ctx.ui.select(t.manual, Object.values(options));
  const mode = exact ? 'model' : (Object.keys(options) as Mode[]).find(key => options[key] === choice);
  if (!mode) return;
  const selected = await scope(ctx, available);
  if (!selected.length) return;
  const models = exact ? new Map([[provider!, exact]]) : await chooseModels(ctx, config, selected, mode);
  if (!models) return;
  const plans = selected.map(target => {
    if (exact) return { target, plan: prepare({...target.relay, api:exact.api, modelMap:undefined}, 'model', exact) };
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

  const failures: Failure[] = [];
  const results = new Map<Target, Result>();
  const lines: string[] = [];
  for (const { target, plan } of plans) {
    const details: string[] = [];
    const result = await probe(plan, config.settings?.timeoutMs, details);
    results.set(target, result);
    if (mode === "network" && plan.origin.startsWith("http:")) details.push(t.plainHttp);
    const text = result.outcome === "ok" ? `${t.ok} ${result.ms}ms` : outcomes[result.outcome];
    const summary = fmt(t.result, label(target), text) + (details.length ? fmt(t.details, details.join(" · ")) : "");
    const hint = result.outcome === 'ok' ? '' : fmt(t.nextSteps, nextStep(result.outcome));
    if (hint) failures.push({provider:target.provider, id:target.relay.id, outcome:result.outcome, summary, hint});
    lines.push(hint ? `${summary}\n${hint}` : summary);
  }
  const hint = mode === "auth" ? t.authHint : "";
  ctx.ui.notify(`${fmt(t.summary, modes[mode])}${hint}\n${lines.join("\n")}`,
    [...results.values()].every(r => r.outcome === "ok") ? "info" : "warning");
  // A remote ID tested outside the configured catalog cannot establish the
  // health of any configured model, even when their names coincide.
  if (exact) return failures;
  try {
    await saveResults(config, results);
  } catch {
    ctx.ui.notify(t.cacheWriteFailed, "warning");
  }
  return failures;
}
