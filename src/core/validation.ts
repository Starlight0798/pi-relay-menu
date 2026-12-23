import { validateHeaderName, validateHeaderValue } from 'node:http';
import type { Relay, RelayConfig } from './types.ts';
import { coreText as t } from '../i18n/core.ts';
import { fmt } from '../i18n/index.ts';

export function checkUrl(address: string) {
  let url: URL;
  try { url = new URL(address); } catch { throw new Error(t.invalidBaseUrl); }
  if (!/^https?:\/\//i.test(address) || /[\s\\?#]/.test(address) || url.username || url.password) {
    throw new Error(t.baseUrlRequirements);
  }
  return url;
}

function text(s: unknown): s is string {
  return typeof s === 'string' && !!s.trim() && !/[\x00-\x1f\x7f-\x9f]/.test(s);
}

// Only numeric positions and static messages may cross the storage error boundary.
export class InvalidRelayUrl extends Error {}
export function validateConfig(value: unknown): RelayConfig {
  if (!isObject(value) || (value.version !== 1 && value.version !== undefined) || !isObject(value.providers)) throw new Error(t.needsV1Providers);
  for (const [index,[provider, group]] of Object.entries(value.providers).entries()) {
    if (!text(provider) || provider in Object.prototype || !isObject(group) || !Array.isArray(group.relays)) throw new Error(t.invalidProviderOrRelays);
    validateProvider(provider, group);
    const ids = new Set<string>();
    for (const r of group.relays) {
      if (!isRelay(r) || !text(r.name) || !text(r.id) || !text(r.apiKey) || /^[!$]/.test(r.apiKey.trimStart()) ||
        (r.note !== undefined && r.note !== '' && !text(r.note)) || (r.api !== undefined && !text(r.api)) ||
        [r.favorite,r.disabled].some(v=>v !== undefined && typeof v !== 'boolean') ||
        (r.lastUsed !== undefined && !Number.isSafeInteger(r.lastUsed))) throw new Error(`${provider}${t.separator}${t.invalidRelayConfig}`);
      try { checkUrl(r.baseUrl); } catch {
        throw new InvalidRelayUrl(fmt(t.invalidUrlAt,index+1,ids.size+1));
      }
      validateOverrides(r);
      if (ids.has(r.id)) throw new Error(`${provider}${t.separator}${t.duplicateRelayId}`);
      ids.add(r.id);
    }
    if (group.current !== undefined && !group.relays.some(r=>r.id === group.current && !r.disabled)) throw new Error(`${provider}${t.separator}${t.selectedRelayMissing}`);
    if (group.previous !== undefined && (!group.current || group.previous === group.current ||
        !group.relays.some(r => r.id === group.previous && !r.disabled))) throw new Error(`${provider}${t.separator}${t.invalidPrevious}`);
  }
  const s = value.settings;
  if (s !== undefined && (!isObject(s) || (s.language !== undefined && s.language !== 'zh-CN' && s.language !== 'en') || (s.hideStatus !== undefined && typeof s.hideStatus !== 'boolean') ||
    (s.sort !== undefined && !['recent','name','original'].includes(String(s.sort))) ||
    (s.timeoutMs !== undefined && (typeof s.timeoutMs !== 'number' || !Number.isInteger(s.timeoutMs) || s.timeoutMs < 1000 || s.timeoutMs > 60000)))) throw new Error(t.invalidSettings);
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
        (defaults.api !== undefined && !text(defaults.api))) throw new Error(`${provider}${t.separator}${t.invalidDefaults}`);
    validateOverrides({ name: provider, ...defaults });
  }
  if (models === undefined) return;
  if (!Array.isArray(models) || !models.length) throw new Error(`${provider}${t.separator}${t.modelsNonEmpty}`);
  const allowed = ['id','name','api','input','reasoning','thinkingLevelMap','contextWindow','maxTokens','cost','compat'];
  const ids = new Set<string>();
  for (const model of models) {
    if (!isObject(model) || Object.keys(model).some(k => !allowed.includes(k)) || !text(model.id) ||
        model.id !== model.id.trim() || ids.has(model.id) || (model.name !== undefined && !text(model.name)) ||
        (model.api === undefined ? !isObject(defaults) || !text(defaults.api) : !text(model.api))) {
      throw new Error(`${provider}${t.separator}${t.invalidModelFields}`);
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
      throw new Error(`${provider}${t.separator}${t.invalidModelCapabilities}`);
    }
    validateOverrides({ name: provider, compat: model.compat });
  }
}

export function validateOverrides(relay: { name: string; headers?: unknown; compat?: unknown }) {
  const { headers, compat, name } = relay;
  if (headers !== undefined) {
    if (!isObject(headers)) throw new Error(`${name}: ${t.headersObject}`);
    const seen = new Set<string>();
    for (const [key, value] of Object.entries(headers)) {
      const lower = key.toLowerCase();
      if (seen.has(lower)) throw new Error(fmt(`${name}: ${t.duplicateHeader}`, key));
      seen.add(lower);
      try {
        validateHeaderName(key);
        if (lower === "__proto__" || typeof value !== "string" || !value.trim() || value.trimStart().startsWith("!")) throw new Error();
        validateHeaderValue(key, value);
      } catch {
        throw new Error(`${name}: ${t.invalidHeaders}`);
      }
    }
  }
  if (compat !== undefined) {
    if (!isObject(compat)) throw new Error(`${name}: ${t.compatObject}`);
    for (const [key, value] of Object.entries(compat)) {
      if (!key.trim() || key === "__proto__" || value === null ||
          (/^(supports|requires|sendSessionAffinityHeaders)/.test(key) && typeof value !== "boolean") ||
          (key === "maxTokensField" && value !== "max_tokens" && value !== "max_completion_tokens") ||
          (key === "thinkingFormat" && typeof value !== "string") ||
          (nestedCompat.includes(key) && !isObject(value))) {
        throw new Error(fmt(`${name}: ${t.invalidCompat}`, key));
      }
    }
  }
}
export const nestedCompat = ['openRouterRouting','vercelGatewayRouting','chatTemplateKwargs','chatTemplateArgs'];
