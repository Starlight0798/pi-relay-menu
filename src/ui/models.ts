import type { ExtensionContext, ProviderModelConfig } from '@earendil-works/pi-coding-agent';
import type { Commit, CustomModel, ModelMode, ProviderProfiles, RelayConfig } from '../core/types.ts';
import { isObject, upgradeDraft, validateConfig } from '../core/validation.ts';
import { fmt } from '../i18n/index.ts';
import { modelText as t } from '../i18n/models.ts';

const overrides = {chat:'modelOverrides', image:'imageModelOverrides', classifier:'classifierModelOverrides'} as const;
type Kind = keyof typeof overrides;
const kinds = Object.keys(overrides) as Kind[];
const modes: ModelMode[] = ['inherit','merge','replace'];

export function modeOf(config: RelayConfig, group: ProviderProfiles): ModelMode {
  return group.modelMode ?? (group.models?.length ? config.version === 1 ? 'replace' : 'merge' : 'inherit');
}

// An ID is unique within its type, not across the whole provider. Keep orphaned
// overrides and inactive definitions reachable so they can still be removed.
export function modelRows(ctx: ExtensionContext, provider: string, group: ProviderProfiles, mode: ModelMode) {
  return kinds.flatMap(type => {
    const custom = new Map(group.models?.filter(m => (m.type ?? 'chat') === type).map(m => [m.id, m]));
    const patches = new Map(Object.entries(group[overrides[type]] ?? {}));
    const registry = new Map<string, ProviderModelConfig>();
    if (mode !== 'replace') {
      try {
        for (const model of ctx.modelRegistry.getModelsOfType(type, provider)) {
          if (model.api !== 'pi-virtual') registry.set(model.id, model);
        }
      } catch { throw new Error(t.unavailable); }
    }
    const ids = new Set([...custom.keys(), ...registry.keys(), ...patches.keys()]);
    return Array.from(ids, id => {
      const definition = custom.get(id), patch = patches.get(id);
      const local = mode !== 'inherit' && definition;
      const model = local || registry.get(id);
      const source = local ? t.custom : model ? t.registry : t.missing;
      const tags = [source, definition && !local && `${t.custom} (${t.inactive})`, patch && t.patch];
      const label = `${type} / ${id} · ${tags.filter(Boolean).join(' · ')}`;
      return {type, id, definition, model, patch, source, label, baseline: registry.get(id)};
    });
  });
}

async function editJSON(ctx: ExtensionContext, title: string, initial: {headers?: Record<string,string>}) {
  const draft = structuredClone(initial);
  if (draft.headers) for (const name of Object.keys(draft.headers)) draft.headers[name] = '!keep';
  const text = await ctx.ui.editor(title, JSON.stringify(draft, null, 2));
  if (text === undefined) return;
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new Error(t.invalid); }
  if (!isObject(value) || !Object.keys(value).length) throw new Error(t.invalid);
  if (isObject(value.headers)) {
    for (const [name, header] of Object.entries(value.headers)) {
      if (header !== '!keep') continue;
      if (!initial.headers || !Object.hasOwn(initial.headers, name)) throw new Error(t.invalid);
      value.headers[name] = initial.headers[name];
    }
  }
  return value;
}

async function add(ctx: ExtensionContext, group: ProviderProfiles): Promise<CustomModel | undefined> {
  const labels = kinds.map(type => t[type]);
  const choice = await ctx.ui.select(t.type, labels);
  if (!choice) return;
  const type = kinds[labels.indexOf(choice)];
  const id = (await ctx.ui.input(fmt(t.id, type)))?.trim();
  if (id === undefined) return;
  if (!id || group.models?.some(m => (m.type ?? 'chat') === type && m.id === id)) throw new Error(t.invalidId);
  let api: string | undefined;
  if (type !== 'chat' || !group.defaults?.api) {
    api = (await ctx.ui.input(fmt(t.api, id)))?.trim();
    if (api === undefined) return;
    if (!api) throw new Error(t.invalid);
  }
  if (type === 'classifier') {
    const size = await ctx.ui.input(fmt(t.window, id));
    if (size === undefined) return;
    return {type, id, api, contextWindow:Number(size)};
  }
  if (type === 'image') return {type, id, api, output:['image']};
  return api ? {id, api} : {id};
}

export async function manageModels(ctx: ExtensionContext, config: RelayConfig, commit: Commit) {
  const {ui} = ctx;
  const providers = Object.keys(config.providers);
  if (!providers.length) return ui.notify(t.empty, 'info');
  const provider = await ui.select(t.provider, providers);
  if (!provider) return;
  const next = structuredClone(config);
  // Upgrading one provider must not change the meaning of another v1 catalog.
  upgradeDraft(next);
  const group = next.providers[provider];
  const mode = modeOf(next, group);
  const rows = modelRows(ctx, provider, group, mode);
  const modeLabel = fmt(t.mode, mode);
  const options = [modeLabel, t.add, ...rows.map(r => r.label)];
  const choice = await ui.select(fmt(t.list, provider, rows.filter(r => r.model).length), options);
  if (!choice) return;
  let action = choice;
  if (choice === modeLabel) {
    const labels = modes.map(m => t[m]);
    const selected = await ui.select(modeLabel, labels);
    if (!selected) return;
    const target = modes[labels.indexOf(selected)];
    if (target === mode) return;
    if (target === 'replace' && !group.models?.length) return ui.notify(t.needModels, 'warning');
    group.modelMode = target;
    action = fmt(t.mode, target);
  } else if (choice === t.add) {
    const model = await add(ctx, group);
    if (!model) return;
    (group.models ??= []).push(model);
    if (mode === 'inherit') group.modelMode = 'merge';
    action = `${t.add} · ${model.type ?? 'chat'} / ${model.id}`;
  } else {
    const {type, id, model, definition, patch} = rows[options.indexOf(choice) - 2];
    const field = overrides[type];
    const actions = [...(definition ? [t.edit,t.remove] : []), ...(model ? [t.override] : []), ...(patch ? [t.reset] : [])];
    const selected = await ui.select(choice, actions);
    if (!selected) return;
    action = `${selected} · ${type} / ${id}`;
    if (selected === t.remove) {
      group.models = group.models?.filter(m => m !== definition);
      if (!group.models?.length) {
        delete group.models;
        delete group.modelMode;
      }
    } else if (selected === t.reset) {
      const map = group[field]!;
      delete map[id];
      if (!Object.keys(map).length) delete group[field];
    } else {
      const editing = selected === t.edit;
      const title = fmt(t.editor, action, editing ? 'models' : field);
      const value = await editJSON(ctx, title, editing ? definition! : patch ?? {});
      if (!value) return;
      if (editing) {
        if (value.id !== id || (value.type ?? 'chat') !== type) throw new Error(t.identity);
        group.models![group.models!.indexOf(definition!)] = value as CustomModel;
      } else {
        group[field] = {...group[field], [id]:value};
      }
    }
  }
  const validated = validateConfig(next);
  const scope = fmt(t.scope, mode, modeOf(validated, validated.providers[provider]));
  if (!await ui.confirm(fmt(t.save, provider, action), config.version === 1 ? `${scope} ${t.upgrade}` : scope)) return;
  await commit(validated, 'edit');
  ui.notify(fmt(t.saved, provider), 'info');
}
