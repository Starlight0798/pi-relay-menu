import { validateHeaderName, validateHeaderValue } from 'node:http';
import type { Relay, RelayConfig } from './types.ts';

export function checkUrl(address: string) {
  let url: URL;
  try { url = new URL(address); } catch { throw new Error('Base URL 无效'); }
  if (!/^https?:\/\//i.test(address) || /[\s\\?#]/.test(address) || url.username || url.password) {
    throw new Error('请使用不含凭据、查询参数或片段的 HTTP(S) Base URL');
  }
  return url;
}

function text(s: unknown): s is string {
  return typeof s === 'string' && !!s.trim() && !/[\x00-\x1f\x7f-\x9f]/.test(s);
}

export function validateConfig(value: unknown): RelayConfig {
  if (!isObject(value) || (value.version !== 1 && value.version !== undefined) || !isObject(value.providers)) throw new Error('需要 v1 providers 配置');
  for (const [provider, group] of Object.entries(value.providers)) {
    if (!text(provider) || provider in Object.prototype || !isObject(group) || !Array.isArray(group.relays)) throw new Error('Provider 或线路列表无效');
    validateProvider(provider, group);
    const ids = new Set<string>();
    for (const r of group.relays) {
      if (!isRelay(r) || !text(r.name) || !text(r.id) || !text(r.apiKey) || /^[!$]/.test(r.apiKey.trimStart()) ||
        (r.note !== undefined && r.note !== '' && !text(r.note)) || (r.api !== undefined && !text(r.api)) ||
        [r.favorite,r.disabled].some(v=>v !== undefined && typeof v !== 'boolean') ||
        (r.lastUsed !== undefined && !Number.isSafeInteger(r.lastUsed))) throw new Error(`${provider}：线路配置或 modelMap 无效`);
      checkUrl(r.baseUrl);
      validateOverrides(r);
      if (ids.has(r.id)) throw new Error(`${provider}：线路 ID 重复`);
      ids.add(r.id);
    }
    if (group.current !== undefined && !group.relays.some(r=>r.id === group.current && !r.disabled)) throw new Error(`${provider}：选中线路不存在或已停用`);
  }
  const s = value.settings;
  if (s !== undefined && (!isObject(s) || (s.hideStatus !== undefined && typeof s.hideStatus !== 'boolean') ||
    (s.sort !== undefined && !['recent','name','original'].includes(String(s.sort))) ||
    (s.timeoutMs !== undefined && (typeof s.timeoutMs !== 'number' || !Number.isInteger(s.timeoutMs) || s.timeoutMs < 1000 || s.timeoutMs > 60000)))) throw new Error('插件设置无效');
  return { ...value, version: 1 } as RelayConfig;
}
function isRelay(value: unknown): value is Relay {
  if (!value || typeof value !== "object") return false;
  const relay = value as Partial<Relay>;
  const map = relay.modelMap;
  if (map !== undefined && (!map || typeof map !== "object" || Array.isArray(map) ||
    !Object.entries(map).every(([id, target]) => text(id) && id === id.trim() &&
      text(target) && target === target.trim()))) return false;
  return typeof relay.id === "string" && typeof relay.name === "string" &&
    typeof relay.baseUrl === "string" && typeof relay.apiKey === "string";
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function validateProvider(provider: string, group: Record<string, unknown>) {
  const { defaults, models } = group;
  if (defaults !== undefined) {
    if (!isObject(defaults) || Object.keys(defaults).some(k => !['api','headers','compat'].includes(k)) ||
        (defaults.api !== undefined && !text(defaults.api))) throw new Error(`${provider}：defaults 仅支持 api、headers、compat`);
    validateOverrides({ name: provider, ...defaults });
  }
  if (models === undefined) return;
  if (!Array.isArray(models) || !models.length) throw new Error(`${provider}：models 必须为非空数组，请移除空的 models`);
  const allowed = ['id','name','api','input','reasoning','thinkingLevelMap','contextWindow','maxTokens','cost','compat'];
  const ids = new Set<string>();
  for (const model of models) {
    if (!isObject(model) || Object.keys(model).some(k => !allowed.includes(k)) || !text(model.id) ||
        model.id !== model.id.trim() || ids.has(model.id) || (model.name !== undefined && !text(model.name)) ||
        (model.api === undefined ? !isObject(defaults) || !text(defaults.api) : !text(model.api))) {
      throw new Error(`${provider}：检查模型字段、唯一 ID 和协议（defaults.api 或模型 api）`);
    }
    ids.add(model.id);
    const { input, reasoning, cost, thinkingLevelMap: levels } = model;
    const rates = ['input','output','cacheRead','cacheWrite'];
    if ((input !== undefined && (!Array.isArray(input) || !input.includes('text') || input.some(x => x !== 'text' && x !== 'image'))) ||
        (reasoning !== undefined && typeof reasoning !== 'boolean') ||
        [model.contextWindow,model.maxTokens].some(n => n !== undefined && (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 1)) ||
        (cost !== undefined && (!isObject(cost) || Object.keys(cost).length !== rates.length || rates.some(k => {
          const n = cost[k]; return typeof n !== 'number' || !Number.isFinite(n) || n < 0;
        }))) || (levels !== undefined && (!isObject(levels) || Object.entries(levels).some(([k,v]) =>
          !['off','minimal','low','medium','high','xhigh','max'].includes(k) || (v !== null && !text(v)))))) {
      throw new Error(`${provider}：模型能力、思考等级、上下文长度或价格无效`);
    }
    validateOverrides({ name: provider, compat: model.compat });
  }
}

export function validateOverrides(relay: { name: string; headers?: unknown; compat?: unknown }) {
  const { headers, compat, name } = relay;
  if (headers !== undefined) {
    if (!isObject(headers)) throw new Error(`${name}: headers 必须是 JSON 对象`);
    const seen = new Set<string>();
    for (const [key, value] of Object.entries(headers)) {
      const lower = key.toLowerCase();
      if (seen.has(lower)) throw new Error(`${name}: headers 中有重复的请求头 ${key}`);
      seen.add(lower);
      try {
        validateHeaderName(key);
        if (lower === "__proto__" || typeof value !== "string" || !value.trim() || value.trimStart().startsWith("!")) throw new Error();
        validateHeaderValue(key, value);
      } catch {
        throw new Error(`${name}: headers 必须使用合法的 HTTP 头名和非空字符串值，不支持 !命令`);
      }
    }
  }
  if (compat !== undefined) {
    if (!isObject(compat)) throw new Error(`${name}: compat 必须是 JSON 对象`);
    for (const [key, value] of Object.entries(compat)) {
      if (!key.trim() || key === "__proto__" || value === null ||
          (/^(supports|requires|sendSessionAffinityHeaders)/.test(key) && typeof value !== "boolean") ||
          (key === "maxTokensField" && value !== "max_tokens" && value !== "max_completion_tokens") ||
          (key === "thinkingFormat" && typeof value !== "string") ||
          (nestedCompat.includes(key) && !isObject(value))) {
        throw new Error(`${name}: compat.${key} 的值无效`);
      }
    }
  }
}
export const nestedCompat = ['openRouterRouting','vercelGatewayRouting','chatTemplateKwargs','chatTemplateArgs'];
