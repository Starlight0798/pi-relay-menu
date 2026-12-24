import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import { composeCatalog } from '../core/catalog.ts';
import type { ProviderProfiles, Relay, RelayConfig } from '../core/types.ts';
import { fmt } from '../i18n/index.ts';
import { modelText as t } from '../i18n/models.ts';
import { modeOf, modelRows } from './models.ts';

type Row = ReturnType<typeof modelRows>[number];
type Effective = ReturnType<typeof composeCatalog>[number];
type Layer = [string, object | undefined];

// Never stringify a relay or model. URLs can have credentials in paths, and
// even header names and opaque compat keys can contain private information.
export function safeLabel(value: string) {
  return /:\/\/|[\x00-\x1f\x7f?$]|^sk-|^Bearer /i.test(value) ? t.redacted : value;
}

function summary(field: string, layers: Layer[]) {
  const sources = new Map<string, string>();
  for (const [source, values] of layers) {
    for (const key of Object.keys(values ?? {})) sources.set(field === 'headers' ? key.toLowerCase() : key, source);
  }
  const labels = [...new Set(sources.values())];
  return `${field}: ${fmt(t.count, sources.size)}${labels.length ? ` [${labels.join(' + ')}]` : ''}`;
}

function details(group: ProviderProfiles, relay: Relay, row?: Row, effective?: Effective) {
  const {model, patch, source = t.registry, type = 'chat'} = row ?? {};
  const chat = type === 'chat';
  const defaults = group.defaults;
  const custom = model && model === row?.definition;
  const api = effective?.api ?? relay.api ?? defaults?.api;
  const apiSource = chat && relay.api ? t.relay : custom && model.api ? t.custom
    : chat && defaults?.api ? t.defaults : t.registry;
  const lines = [
    `api: ${api ? safeLabel(api) : '—'} [${apiSource}]`,
    `baseUrl: ${t.redacted} [${t.relay}]`,
    `apiKey: ${t.redacted} [${t.relay}]`,
    summary('headers', [[t.defaults,defaults?.headers], [source,model?.headers], [t.patch,patch?.headers], [t.relay,relay.headers]]),
  ];
  if (type !== 'image') {
    const compat = (values: Relay['compat']) => chat ? values : Object.fromEntries(Object.entries(values ?? {})
      .filter(([key]) => key === 'imageInput' || key === 'sendImageOptInHeader'));
    const base: Layer[] = [[t.defaults,compat(defaults?.compat)], [source,model && 'compat' in model ? model.compat : undefined]];
    if (!custom) base.reverse();
    lines.push(summary('compat', [...base, [t.patch,patch && 'compat' in patch ? patch.compat : undefined], [t.relay,compat(relay.compat)]]));
  }
  if (relay.authHeader !== undefined) lines.push(`authHeader: ${relay.authHeader} [${t.relay}]`);
  if (!row || !model || !effective) return lines;
  lines.unshift(`${t.source}: ${source}${patch ? ` + ${t.patch}` : ''}`);
  if (chat && relay.modelMap && Object.hasOwn(relay.modelMap, row.id)) {
    lines.push(`${t.target}: ${safeLabel(relay.modelMap[row.id])} [${t.relay} · modelMap]`);
  }
  for (const key of ['input','output','contextWindow','reasoning','maxTokens']) {
    const value = Reflect.get(effective,key);
    if (value === undefined) continue;
    const origin = patch && Object.hasOwn(patch,key) ? t.patch : Object.hasOwn(model,key) ? source : t.fallback;
    lines.push(`${key}: ${Array.isArray(value) ? value.join(', ') : value} [${origin}]`);
  }
  // Advanced settings can contain arbitrary provider-specific keys and values.
  // Count those without printing them, and show only known numeric limits.
  for (const key of ['samplingParams', 'samplingParamsByThinkingLevel', 'thinkingLevelMap', 'promptCache', 'inputLimits']) {
    if (Reflect.get(effective,key)) lines.push(summary(key, [[source, Reflect.get(model,key)], [t.patch, patch && Reflect.get(patch,key)]]));
  }
  for (const path of ['maxRequestBytes','images.maxPerRequest','images.maxPerMessage','images.resize.maxWidth',
    'images.resize.maxHeight','images.resize.maxBytes','images.resize.jpegQuality']) {
    const read = (limits: unknown) => path.split('.').reduce<unknown>((obj,key) =>
      obj && typeof obj === 'object' ? Reflect.get(obj,key) : undefined, limits);
    const value = read(effective.inputLimits);
    if (typeof value === 'number') lines.push(`inputLimits.${path}: ${value} [${read(patch?.inputLimits) !== undefined ? t.patch : source}]`);
  }
  for (const key of ['input','output','cacheRead','cacheWrite','imageOutput'] as const) {
    const rate = effective.cost?.[key];
    const origin = patch?.cost?.[key] !== undefined ? t.patch : model.cost?.[key] !== undefined ? source : t.fallback;
    if (rate !== undefined) lines.push(`cost.${key}: ${rate} [${origin}]`);
  }
  return lines;
}

export async function inspect(ctx: ExtensionContext, config: RelayConfig, target?: {provider: string; relayId: string}) {
  const {ui} = ctx;
  const entries = Object.entries(config.providers).flatMap(([provider,group]) => group.relays.map(relay => ({provider,group,relay})));
  if (!entries.length) return ui.notify(t.noRelay, 'info');
  const labels = entries.map(({provider,group,relay}, i) => {
    const state = relay.disabled ? t.disabled : relay.id === group.current ? t.current : t.preview;
    return `${i+1}. ${safeLabel(provider)} / ${safeLabel(relay.name)} · ${state}`;
  });
  const index = target
    ? entries.findIndex(e => e.provider === target.provider && e.relay.id === target.relayId)
    : labels.indexOf(await ui.select(t.inspect,labels) ?? '');
  if (index < 0) {
    if (target) ui.notify(t.noRelay, 'warning');
    return;
  }
  const {provider,group,relay} = entries[index];
  const mode = modeOf(config,group);
  const rows = modelRows(ctx,provider,group,mode).filter(row => row.model);
  const options = rows.map((r,i) => `${r.type} / ${safeLabel(r.id)} · ${r.source}${r.patch ? ` + ${t.patch}` : ''} · #${i+1}`);
  const heading = fmt(t.mode,mode);
  const selected = await ui.select(fmt(t.effective,labels[index]), [heading, ...details(group,relay), ...options.length ? options : [t.noModels]]);
  if (!selected) return;
  const row = rows[options.indexOf(selected)];
  if (!row) return;
  const baseline = rows.flatMap(r => r.baseline ? [r.baseline] : []);
  const catalog = composeCatalog(baseline, {...group, modelMode:mode}, relay);
  const effective = catalog.find(m => (m.type ?? 'chat') === row.type && m.id === row.id);
  await ui.select(fmt(t.effective,selected), [heading, ...details(group,relay,row,effective)]);
}
