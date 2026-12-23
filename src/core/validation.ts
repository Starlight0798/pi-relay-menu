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
export function upgradeDraft(config: RelayConfig) {
  if (config.version === 2) return;
  for (const group of Object.values(config.providers)) if (group.models) group.modelMode ??= 'replace';
  config.version = 2;
}
export function validateConfig(value: unknown): RelayConfig {
  if (!isObject(value) || (value.version !== 1 && value.version !== 2 && value.version !== undefined) || !isObject(value.providers)) throw new Error(t.needsV1Providers);
  const version = value.version ?? 1;
  const providers = { ...value.providers };
  for (const [index,[provider, group]] of Object.entries(value.providers).entries()) {
    if (!text(provider) || provider in Object.prototype || !isObject(group) || !Array.isArray(group.relays)) throw new Error(t.invalidProviderOrRelays);
    // Runtime receives a group, not the file version. Preserve the legacy implicit replacement.
    if (version === 2 && group.models !== undefined && group.modelMode === undefined) {
      providers[provider] = { ...group, modelMode: 'merge' };
    }
    validateProvider(provider, providers[provider] as Record<string, unknown>, version);
    const ids = new Set<string>();
    for (const r of group.relays) {
      if (!isRelay(r) || !text(r.name) || !text(r.id) || !text(r.apiKey) || r.apiKey.trimStart().startsWith('!') ||
        (version === 1 ? r.apiKey.trimStart().startsWith('$') : !safeReference(r.apiKey)) ||
        (r.authHeader !== undefined && typeof r.authHeader !== 'boolean') ||
        (r.note !== undefined && r.note !== '' && !text(r.note)) || (r.api !== undefined && !validApi(r.api, 'chat')) ||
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
  return { ...value, providers, version } as RelayConfig;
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

// References are passed through to Pi, never evaluated during validation or catalog composition.
function safeReference(value: string) {
  return !value.replace(/\$(?:[A-Za-z_][A-Za-z0-9_]*|\{[A-Za-z_][A-Za-z0-9_]*\}|[$!])/g, '').includes('$');
}

const levels = ['off','minimal','low','medium','high','xhigh','max'];
const rates = ['input','output','cacheRead','cacheWrite'];
const positiveInt = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n > 0;
const nonnegative = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n >= 0;
const identifier = (s: unknown): s is string => text(s) && s === s.trim();

function fields(value: unknown, allowed: string[]): value is Record<string, unknown> {
  return isObject(value) && Object.keys(value).every(k => allowed.includes(k));
}

function validCost(cost: unknown, partial: boolean) {
  if (!fields(cost, [...rates, 'imageOutput', 'tiers'])) return false;
  const { tiers, ...prices } = cost;
  return (partial || rates.every(k => Object.hasOwn(prices,k))) && Object.values(prices).every(nonnegative) &&
    (tiers === undefined || (Array.isArray(tiers) && tiers.every(tier =>
      fields(tier, [...rates, 'inputTokensAbove']) && rates.every(k => nonnegative(tier[k])) &&
      Number.isSafeInteger(tier.inputTokensAbove) && nonnegative(tier.inputTokensAbove))));
}

function validLimits(value: unknown) {
  if (!fields(value, ['maxRequestBytes','images']) || (value.maxRequestBytes !== undefined && !positiveInt(value.maxRequestBytes))) return false;
  const { images } = value;
  if (images === undefined) return true;
  if (!fields(images, ['maxPerRequest','maxPerMessage','resize'])) return false;
  const { resize, ...counts } = images;
  return Object.values(counts).every(positiveInt) && (resize === undefined ||
    (fields(resize, ['maxWidth','maxHeight','maxBytes','jpegQuality']) && Object.values(resize).every(positiveInt) &&
      (resize.jpegQuality === undefined || Number(resize.jpegQuality) <= 100)));
}

const modelFields = {
  chat: ['reasoning','thinkingLevelMap','promptCache','contextWindow','maxTokens','samplingParams','samplingParamsByThinkingLevel','compat'],
  image: ['output'],
  classifier: ['contextWindow','compat'],
};
type Kind = keyof typeof modelFields;
const knownApis = {
  chat: ['openai-completions','mistral-conversations','openai-responses','azure-openai-responses','openai-codex-responses',
    'anthropic-messages','bedrock-converse-stream','google-generative-ai','google-vertex','google-interactions','pi-messages'],
  image: ['openrouter-chat-images','openrouter-images','pi-image'],
  classifier: ['typesafe-system-one','cloudflare-workers-ai-system-one','llama-cpp-classify','openai-decisions','pi-decision'],
};
function validApi(api: unknown, type: Kind) {
  return identifier(api) && api !== 'pi-virtual' && !Object.entries(knownApis).some(([kind,apis]) => kind !== type && apis.includes(api));
}

function validCapabilities(model: Record<string, unknown>, type: Kind, override: boolean) {
  const { input, output, cost, inputLimits, reasoning, thinkingLevelMap, promptCache, samplingParams,
    samplingParamsByThinkingLevel: sampling, contextWindow, maxTokens, compat } = model;
  const modalities = (v: unknown): v is string[] => Array.isArray(v) && v.length > 0 && v.every(x => x === 'text' || x === 'image');
  return (input === undefined || (modalities(input) && (type !== 'chat' || input.includes('text')))) &&
    (output === undefined || (modalities(output) && output.includes('image'))) &&
    (cost === undefined || validCost(cost, override)) && (inputLimits === undefined || validLimits(inputLimits)) &&
    (reasoning === undefined || typeof reasoning === 'boolean') &&
    (contextWindow === undefined ? override || type !== 'classifier' : positiveInt(contextWindow)) &&
    (maxTokens === undefined || positiveInt(maxTokens)) &&
    (thinkingLevelMap === undefined || (fields(thinkingLevelMap, levels) && Object.values(thinkingLevelMap).every(v => v === null || text(v)))) &&
    (promptCache === undefined || (fields(promptCache, ['short','long']) && Object.values(promptCache).every(n => nonnegative(n) && n !== 0))) &&
    (samplingParams === undefined || isObject(samplingParams)) &&
    (sampling === undefined || (fields(sampling, levels) && Object.values(sampling).every(isObject))) &&
    (type !== 'classifier' || compat === undefined || fields(compat, ['imageInput','sendImageOptInHeader']));
}

function validateProvider(provider: string, group: Record<string, unknown>, version: 1 | 2) {
  const { defaults, models, modelMode } = group;
  const invalid = () => new Error(`${provider}${t.separator}${t.invalidModelFields}`);
  if (group.providerName !== undefined && !text(group.providerName)) throw invalid();
  if (defaults !== undefined) {
    if (!fields(defaults, ['api','headers','compat']) || (defaults.api !== undefined && !validApi(defaults.api, 'chat'))) {
      throw new Error(`${provider}${t.separator}${t.invalidDefaults}`);
    }
    validateOverrides({ name: provider, ...defaults });
  }
  if (modelMode !== undefined && modelMode !== 'inherit' && modelMode !== 'merge' && modelMode !== 'replace') throw invalid();
  if ((models !== undefined || modelMode === 'replace') && (!Array.isArray(models) || !models.length)) {
    throw new Error(`${provider}${t.separator}${t.modelsNonEmpty}`);
  }
  function validateModel(model: unknown, type: Kind, override: boolean) {
    const allowed = ['name','input','inputLimits','cost', ...modelFields[type]];
    if (!override) allowed.push('id','type','api','rank','label');
    if (version === 2) allowed.push('headers');
    if (!fields(model, allowed) || (model.name !== undefined && !text(model.name)) ||
        (model.label !== undefined && !text(model.label)) || (model.rank !== undefined && !Number.isFinite(model.rank))) throw invalid();
    if (!validCapabilities(model, type, override)) throw new Error(`${provider}${t.separator}${t.invalidModelCapabilities}`);
    validateOverrides({ name: provider, headers: model.headers, compat: model.compat });
  }
  const ids = new Set<string>();
  if (Array.isArray(models)) for (const model of models) {
    if (!isObject(model) || !identifier(model.id)) throw invalid();
    const type = model.type === undefined ? 'chat' : model.type;
    if (type !== 'chat' && type !== 'image' && type !== 'classifier') throw invalid();
    const key = `${type}:${model.id}`;
    if (ids.has(key)) throw invalid();
    ids.add(key);
    const defaultApi = type === 'chat' && isObject(defaults) ? defaults.api : undefined;
    if (model.api !== undefined ? !validApi(model.api, type) : !defaultApi && modelMode !== 'merge' && modelMode !== 'inherit') throw invalid();
    validateModel(model, type, false);
  }
  for (const [type, map] of [['chat',group.modelOverrides], ['image',group.imageModelOverrides], ['classifier',group.classifierModelOverrides]] as const) {
    if (map === undefined) continue;
    if (!isObject(map)) throw invalid();
    for (const [id, patch] of Object.entries(map)) {
      if (!identifier(id) || id in Object.prototype) throw invalid();
      validateModel(patch, type, true);
    }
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
        if (lower === "__proto__" || typeof value !== "string" || !value.trim() || value.trimStart().startsWith("!") || !safeReference(value)) throw new Error();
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
          (key === 'sendImageOptInHeader' && typeof value !== 'boolean') ||
          (key === 'imageInput' && value !== 'assets' && value !== 'images' && value !== 'state-image-urls') ||
          (key === "maxTokensField" && value !== "max_tokens" && value !== "max_completion_tokens") ||
          (key === "thinkingFormat" && typeof value !== "string") ||
          (nestedCompat.includes(key) && !isObject(value))) {
        throw new Error(fmt(`${name}: ${t.invalidCompat}`, key));
      }
    }
  }
}
export const nestedCompat = ['openRouterRouting','vercelGatewayRouting','chatTemplateKwargs','chatTemplateArgs'];
