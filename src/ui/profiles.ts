import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import type { Relay, RelayConfig, Commit } from '../core/types.ts';
import { resolveRelay } from '../core/provider.ts';
import { validateOverrides } from '../core/validation.ts';
import { close, type Navigation } from './navigation.ts';
import type { HomeActions } from './picker.ts';

export type Menu = { ctx: ExtensionContext; config: RelayConfig; active: Map<string, Relay>; commit: Commit; nav?: Navigation; home?: HomeActions; snapshot?: () => RelayConfig };
export type Choice = { provider: string; relay: Relay };

export function label({provider,relay:r}:Choice, active:Map<string,Relay>) {
  const flags = [active.get(provider)?.id === r.id && '✓', r.favorite && '★', r.disabled && '停用', r.baseUrl.startsWith('http:') && '⚠ HTTP'].filter(Boolean);
  return [...flags, r.name, `(${r.baseUrl})`, r.note].filter(Boolean).join(' ');
}

export async function choose(m:Menu, title:string, only?:string) {
  const choices = Object.entries(m.config.providers).filter(([p])=>!only || p===only)
    .flatMap(([provider,g])=>g.relays.map(relay=>({provider,relay})));
  if (!choices.length) { m.ctx.ui.notify('暂无线路，请先添加', 'warning'); return; }
  const labels = choices.map((c,i)=>`${i+1}. ${c.provider} / ${label(c,m.active)}`);
  const answer = await m.ctx.ui.select(title,labels);
  return answer && choices[labels.indexOf(answer)] || undefined;
}

export async function activate(m:Menu, {provider,relay}:Choice) {
  const {config,commit,ctx}=m;
  if (relay.disabled) throw new Error('本站已停用，请先启用');
  config.providers[provider].current=relay.id;
  relay.lastUsed=Math.max(Date.now(), (relay.lastUsed ?? 0) + 1);
  await commit(config);
  close(m);
  ctx.ui.notify(`${provider} 已切换到 ${relay.name}`,'info');
}

export async function advanced({ctx,config,commit}:Menu, {provider,relay}:Choice) {
  // Fields are local overrides; never copy inherited values into a profile.
  const action = await ctx.ui.select(`${relay.name}：仅编辑本站覆盖项`, ["User-Agent", "headers", "compat"]);
  if (!action) return;
  const field = action === "compat" ? "compat" : "headers";
  if (action === "User-Agent") {
    const headers = { ...relay.headers };
    const key = Object.keys(headers).find((k) => k.toLowerCase() === "user-agent") ?? "User-Agent";
    const ua = (await ctx.ui.editor("User-Agent（清空恢复继承）", headers[key] ?? ""))?.trim();
    if (ua === undefined) return;
    if (ua) headers[key] = ua;
    else delete headers[key];
    relay.headers = headers;
  } else {
    const text = await ctx.ui.editor(`${relay.name} / ${field}（JSON 对象；{} 恢复继承）`, JSON.stringify(relay[field] ?? {}, null, 2));
    if (text === undefined) return;
    try {
      relay[field] = JSON.parse(text);
    } catch {
      throw new Error(`${field} 不是合法 JSON，未保存`);
    }
  }
  validateOverrides(relay);
  if (!Object.keys(relay[field] ?? {}).length) delete relay[field];
  if (!(await ctx.ui.confirm("保存高级配置？", `${provider} / ${relay.name}：${action}`))) return;
  await commit(config);
  ctx.ui.notify(`${relay.name}：已保存 ${action}`, 'info');
}

export async function mapModel({ctx,config,commit}:Menu, {provider,relay}:Choice) {
  const resolved = resolveRelay(config.providers[provider], relay);
  const catalog = resolved.catalog ?? ctx.modelRegistry.getAll().filter(m => m.provider === provider)
    .map(m => ({id: m.id, api: resolved.api ?? m.api}));
  if (catalog.some(m => m.api?.startsWith('google-'))) {
    ctx.ui.notify('此映射仅重写请求体的 model 字段，不改 Google URL 中的模型名。','warning');
  }
  const map = new Map(Object.entries(relay.modelMap ?? {}));
  const ids = new Set(map.keys()); // Include stale mappings so they can still be removed.
  if (ctx.model?.provider === provider) ids.add(ctx.model.id);
  for (const model of catalog) ids.add(model.id);
  if (!ids.size) return ctx.ui.notify(`${provider} 没有可选模型`, "warning");
  const models = Array.from(ids, (id) => map.has(id) ? `${id} → ${map.get(id)}` : id);
  const choice = await ctx.ui.select(`${relay.name}：选择 Pi 模型`, models);
  if (!choice) return;
  const id = [...ids][models.indexOf(choice)];
  const target = (await ctx.ui.input(`${relay.name} / ${id}：站点模型 ID${map.has(id) ? "（留空删除映射）" : ""}`, map.get(id)))?.trim();
  if (target === undefined) return;
  if (!target || target === id) {
    if (!map.has(id) || !(await ctx.ui.confirm("删除映射？", `恢复发送 ${id}`))) return;
    map.delete(id);
  } else {
    map.set(id, target);
  }
  if (map.size) relay.modelMap = Object.fromEntries(map);
  else delete relay.modelMap;
  await commit(config);
  ctx.ui.notify(`${relay.name}：${id} → ${map.get(id) ?? id}`, 'info');
}
