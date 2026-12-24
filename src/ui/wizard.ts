import { randomUUID } from 'node:crypto';
import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import { modelMode } from '../core/catalog.ts';
import { selectRelay } from '../core/selection.ts';
import type { Relay } from '../core/types.ts';
import { checkUrl, upgradeDraft, validateConfig } from '../core/validation.ts';
import { diagnostics } from '../diagnostics/index.ts';
import { fmt } from '../i18n/index.ts';
import { profileText as t } from '../i18n/profiles.ts';
import { welcomeText } from '../i18n/welcome.ts';
import { close } from './navigation.ts';
import { choose, type Choice, type Menu } from './profiles.ts';
import { secretInput } from './secret.ts';
import { transfer } from './transfer.ts';

type Start = {provider: string; relay?: Relay};
type FirstModel = {id: string; api: string};

async function start(m: Menu, preferred: string | undefined, registry: Set<string>): Promise<Start | undefined> {
  const {ctx, config} = m;
  const current = ctx.model?.provider;
  if (ctx.mode !== 'tui') {
    const suggestion = preferred || current || 'openai';
    const input = await ctx.ui.input(t.providerName, suggestion);
    if (input !== undefined) return {provider:input.trim() || suggestion};
    return;
  }

  const providers = new Set([preferred, current, ...Object.keys(config.providers), ...registry]);
  const labels = new Map<string,string>();
  for (const name of providers) {
    if (!name || name in Object.prototype) continue;
    const label = name === current ? fmt(t.currentProvider, name) : name;
    labels.set(`${labels.size + 1}. ${label}`, name);
  }
  const actions = [t.createProvider, t.importRelay];
  if (Object.values(config.providers).some(group => group.relays.length)) actions.push(t.copyRelay);
  const rows = [...labels.keys()];
  rows.splice(preferred || current ? 1 : 0, 0, ...actions);
  const selected = await ctx.ui.select(t.pickProvider, rows);
  if (!selected) return;
  if (selected === t.importRelay) {
    const source = await ctx.ui.select(t.importRelay, [welcomeText.models, welcomeText.profiles]);
    if (source) await transfer(ctx, config, m.commit, source === welcomeText.models ? 'models' : 'importFile');
    return;
  }
  if (selected === t.copyRelay) return choose(m, t.copyFrom);
  const provider = selected === t.createProvider ? (await ctx.ui.input(t.newProvider))?.trim() : labels.get(selected);
  if (provider) return {provider};
}

// Empty string means inherit; undefined always means cancellation.
async function protocol(ctx: ExtensionContext, prompt: string, inherit = true) {
  if (ctx.mode !== 'tui') return (await ctx.ui.input(prompt))?.trim();
  const options = ['openai-completions', 'openai-responses', 'anthropic-messages', 'google-generative-ai', t.manualApi];
  if (inherit) options.unshift(t.inherited);
  const value = await ctx.ui.select(inherit ? t.chooseApi : t.modelApi, options);
  if (value === t.manualApi) return (await ctx.ui.input(t.manualApi))?.trim() || undefined;
  return value === t.inherited ? '' : value;
}

export async function editField(ctx: ExtensionContext, {provider, relay:r}: Choice) {
  const {ui} = ctx;
  const fields = [`${t.name} · ${r.name}`, `${t.baseUrl} · ${r.baseUrl}`, `${t.key} · ********`,
    `${t.api} · ${r.api || t.inherited}`, `${t.note} · ${r.note || t.none}`];
  const field = await ui.select(fmt(t.chooseField, provider, r.name), fields);
  if (!field) return;
  const index = fields.indexOf(field);
  const prompt = [t.name, t.baseUrl, t.editKey, t.editApi, t.editNote][index];
  const value = index === 2 ? (await secretInput(ctx, prompt))?.trim() :
    index === 3 ? await protocol(ctx, prompt) : (await ui.input(prompt))?.trim();
  if (value === undefined || (index < 3 && !value)) return;
  switch (index) {
    case 0: r.name = value; break;
    case 1:
      checkUrl(value);
      if (value !== r.baseUrl && !await ui.confirm(t.confirmUrl, `${r.baseUrl}\n→ ${value}`)) return;
      r.baseUrl = value;
      break;
    case 2: r.apiKey = value; break;
    case 3:
      if (value) r.api = value;
      else delete r.api;
      break;
    case 4:
      if (value) r.note = value;
      else delete r.note;
      break;
    default: return;
  }
  return true;
}

async function details(ctx: ExtensionContext, source?: Relay): Promise<Relay | undefined> {
  const name = (await ctx.ui.input(source ? t.copyName : t.relayName))?.trim();
  if (!name) return;
  if (source) {
    const copy = {...structuredClone(source), id:randomUUID(), name};
    delete copy.lastUsed;
    delete copy.disabled;
    return copy;
  }
  const baseUrl = (await ctx.ui.input(t.baseUrl, 'https://example.com/v1'))?.trim();
  if (!baseUrl) return;
  checkUrl(baseUrl);
  const apiKey = (await secretInput(ctx, t.newKey))?.trim();
  if (!apiKey) return;
  const api = await protocol(ctx, t.newApi);
  if (api === undefined) return;
  const relay: Relay = {id:randomUUID(), name, baseUrl, apiKey};
  if (api) relay.api = api;
  return relay;
}

// A blank ID defers setup (null); Esc cancels the dialog (undefined).
async function firstModel(ctx: ExtensionContext, api?: string): Promise<FirstModel | null | undefined> {
  const id = (await ctx.ui.input(t.firstModel))?.trim();
  if (id === undefined) return;
  if (!id) return null;
  api ??= await protocol(ctx, t.modelApi, false);
  if (api) return {id, api};
}

export async function add(m: Menu, preferred?: string) {
  const {ctx, config} = m;
  const {ui} = ctx;
  const registry = new Set(ctx.modelRegistry?.getAll?.().filter(model => model.api !== 'pi-virtual').map(model => model.provider));
  const startAt = await start(m, preferred, registry);
  if (!startAt) return;
  const {provider, relay:source} = startAt;
  if (provider in Object.prototype) throw new Error(t.invalidProvider);
  const relay = await details(ctx, source);
  if (!relay) return;

  // Keep edits and diagnostics local until the user explicitly saves.
  const group = config.providers[provider] ?? {relays:[]};
  const localChat = group.models?.some(item => !item.type || item.type === 'chat');
  const inheritedChat = registry.has(provider) || (ctx.model?.provider === provider && ctx.model.api !== 'pi-virtual');
  // Don't enable dormant definitions in a provider explicitly set to inherit.
  const needsModel = !localChat && (!inheritedChat || modelMode(group) === 'replace') &&
    !(group.modelMode === 'inherit' && group.models?.length);
  let model: FirstModel | null = null;
  if (needsModel && ctx.mode === 'tui') {
    const first = await firstModel(ctx, relay.api ?? group.defaults?.api);
    if (first === undefined) return;
    model = first;
  }
  const shared = group.defaults?.headers || group.models?.some(item => item.headers) ||
    Object.values(group.modelOverrides ?? {}).some(item => item.headers);
  for (;;) {
    const title = [t.review, fmt(t.addRelay, provider, relay.name), relay.baseUrl,
      `${t.key} · ********    ${t.api} · ${relay.api || t.inherited}`,
      model ? fmt(t.modelSummary, model.id, model.api) : needsModel ? t.newProviderHint : t.existingModels,
      relay.note, source && t.copyHint, shared && t.sharedHeaders].filter(Boolean).join('\n');
    const actions = [t.saveSwitch, t.saveOnly, t.testDraft, t.editDetails];
    if (needsModel) actions.push(t.editModel);
    const action = await ui.select(title, actions);
    if (!action) return;
    if (action === t.editDetails) {
      await editField(ctx, {provider, relay});
      if (model && relay.api) model.api = relay.api;
      continue;
    }
    if (action === t.editModel) {
      const first = await firstModel(ctx, relay.api ?? group.defaults?.api);
      if (first !== undefined) model = first;
      continue;
    }
    const draft = structuredClone(config);
    const target = draft.providers[provider] ??= {relays:[]};
    target.relays.push(relay);
    if (model || relay.apiKey.startsWith('$')) upgradeDraft(draft);
    if (model) {
      (target.models ??= []).push(model);
      if (target.modelMode !== 'replace') target.modelMode = 'merge';
    }
    validateConfig(draft);
    if (action === t.testDraft) {
      await diagnostics(ctx, draft, provider, relay.id);
      continue;
    }
    if (action !== t.saveOnly && action !== t.saveSwitch) return;
    if (action === t.saveSwitch) selectRelay(target, relay, m.active.get(provider));
    await m.commit(draft);
    m.config = draft;
    if (action === t.saveSwitch) close(m);
    ui.notify(fmt(t.added, relay.name), 'info');
    return;
  }
}
