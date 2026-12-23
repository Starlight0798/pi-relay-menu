import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { RelayConfig } from "../core/types.ts";
import { saveResults, targets } from "./cache.ts";
import { modes, outcomes, prepare, probe } from "./probes.ts";
import type { Mode, Model, Result, Target } from "./probes.ts";

export { latencyLabels } from "./cache.ts";

const options = {
  network: "网络连通性 · DNS / TCP / TLS（不发送 Key）",
  auth: "鉴权 / 模型列表 · 发送 Key，不生成内容",
  model: "最小模型请求 · 发送 Key，可能产生费用",
};

function display(value: string) {
  return value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ");
}

function label({ provider, relay }: Target) {
  return `${display(provider)} / ${display(relay.name)}`;
}

async function scope(ctx: ExtensionContext, available: Target[]) {
  if (available.length < 2) return available;
  const names = available.map((target, i) => `${i + 1}. ${label(target)}`);
  const all = `全部候选线路（${names.length}）`;
  const batch = "批量选择…";
  for (;;) {
    const choice = await ctx.ui.select('选择诊断范围（已排除停用线路）', [all, batch, ...names]);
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
    const done = `完成选择（${checked.size}）`;
    const item = await ctx.ui.select("选择要诊断的线路", [done, ...items]);
    if (!item) return [];
    if (item === done) return available.filter((_, i) => checked.has(i));
    const index = items.indexOf(item);
    if (index < 0) return [];
    if (!checked.delete(index)) checked.add(index);
  }
}

async function chooseModels(ctx: ExtensionContext, config: RelayConfig, selected: Target[], mode: Mode) {
  const models = new Map<string, Model>();
  for (const { provider, relay } of selected) {
    if (mode === "network" || (mode === "auth" && relay.api) || models.has(provider)) continue;
    const group = config.providers[provider];
    const chat: Model[] = group.models?.map(m => ({ id: m.id, api: m.api ?? group.defaults!.api! })) ??
      ctx.modelRegistry.getModelsOfType('chat', provider).filter(m => m.api !== 'pi-virtual');
    const current = ctx.model;
    if (!group.models && current?.provider === provider && current.api !== 'pi-virtual' && !chat.some(m => m.id === current.id)) chat.unshift(current);
    if (!chat.length) continue;
    const candidates = mode === "auth" ? [...new Map(chat.map(m => [m.api, m])).values()] : chat;
    let model = candidates[0];
    if (candidates.length > 1) {
      const labels = candidates.map(m => display(mode === "auth" ? m.api : `${m.id} (${m.api})`));
      const choice = await ctx.ui.select(`${display(provider)}：选择测试${mode === "auth" ? "协议" : "模型"}（线路协议覆盖优先）`, labels);
      if (!choice) return;
      model = candidates[labels.indexOf(choice)];
      if (!model) return;
    }
    models.set(provider, model);
  }
  return models;
}

export async function diagnostics(ctx: ExtensionContext, config: RelayConfig, provider?: string, relayId?: string): Promise<void> {
  const available = targets(config).filter(t => (provider === undefined || t.provider === provider) &&
    (relayId === undefined || t.relay.id === relayId));
  if (!available.length) return ctx.ui.notify("指定范围内没有启用的线路", "warning");
  const choice = await ctx.ui.select("手动诊断（不使用会话内容）", Object.values(options));
  const mode = (Object.keys(options) as Mode[]).find(key => options[key] === choice);
  if (!mode) return;
  const selected = await scope(ctx, available);
  if (!selected.length) return;
  const models = await chooseModels(ctx, config, selected, mode);
  if (!models) return;
  const plans = selected.map(target => {
    const model = models.get(target.provider);
    const custom = target.relay.catalog?.find(m => m.id === model?.id);
    const relay = custom ? { ...target.relay, api: custom.api, compat: custom.compat } : target.relay;
    return { target, plan: prepare(relay, mode, model) };
  });
  const requests = plans.filter(({ plan }) => plan.request);
  if (requests.length) {
    const details = requests.map(({ target, plan }) =>
      `${label(target)} → ${plan.origin} · ${plan.api}${plan.model ? ` · ${display(plan.model)}` : ""}`).join("\n");
    const http = requests.some(({ plan }) => plan.origin.startsWith("http:"));
    const warning = http ? "⚠ 包含 HTTP 明文连接，Key 和请求头可能被截获！\n" : "";
    if (!await ctx.ui.confirm(`允许发送 ${requests.length} 条线路各自的 Key 和自定义请求头？`,
      `${warning}${details}\n仅使用线路配置，不发送会话，不跟随重定向。`)) return;
    if (mode === "model" && !await ctx.ui.confirm("确认可能产生费用？",
      `向以下线路各发送一次独立的 “Hi” 请求（共 ${requests.length} 次），可能计费。\n${details}`)) return;
  }

  const results = new Map<Target, Result>();
  const lines: string[] = [];
  for (const { target, plan } of plans) {
    const details: string[] = [];
    const result = await probe(plan, config.settings?.timeoutMs, details);
    results.set(target, result);
    if (mode === "network" && plan.origin.startsWith("http:")) details.push("HTTP 明文，未测试 TLS");
    const text = result.outcome === "ok" ? `成功 ${result.ms}ms` : outcomes[result.outcome];
    lines.push(`${label(target)}：${text}${details.length ? `（${details.join(" · ")}）` : ""}`);
  }
  const hint = mode === "auth" ? "（仅验证列表接口，不代表模型可用或 Key 必需）" : "";
  ctx.ui.notify(`${modes[mode]}诊断${hint}\n${lines.join("\n")}`,
    [...results.values()].every(r => r.outcome === "ok") ? "info" : "warning");
  try {
    await saveResults(config, results);
  } catch {
    ctx.ui.notify("无法写入诊断缓存，列表可能仍显示旧结果", "warning");
  }
}
