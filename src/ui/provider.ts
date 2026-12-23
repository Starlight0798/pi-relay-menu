import type { ProviderProfiles } from '../core/types.ts';
import { isObject, validateConfig } from '../core/validation.ts';
import { fmt } from '../i18n/index.ts';
import { profileText as t } from '../i18n/profiles.ts';
import type { Menu } from './profiles.ts';
import { screen } from './navigation.ts';

function editDefaults(group: ProviderProfiles, value: unknown, keep: string) {
  if (!isObject(value)) throw new Error(t.invalidDefaults);
  if (isObject(value.headers)) {
    const original = group.defaults?.headers;
    for (const [key, header] of Object.entries(value.headers)) {
      if (header === keep && original && Object.hasOwn(original, key)) value.headers[key] = original[key];
    }
  }
  if (Object.keys(value).length) group.defaults = value;
  else delete group.defaults;
}

export async function providerSettings(m: Menu) {
  const {ctx:{ui}, config} = m;
  const providers = Object.keys(config.providers);
  if (!providers.length) return ui.notify(t.providerHint, 'info');
  const provider = await ui.select(fmt(t.chooseProvider, t.providerHint), providers);
  if (!provider) return;
  return screen(m, provider, draft => editProvider(draft, provider));
}

async function editProvider({ctx:{ui},config,commit}: Menu, provider:string) {
  if (!Object.hasOwn(config.providers,provider)) return;
  const group = {...config.providers[provider]};
  const fields = [t.defaults, fmt(t.models, group.models?.length ?? 0)];
  const choice = await ui.select(fmt(t.providerScope, provider), fields);
  if (!choice) return;
  const defaults = choice === fields[0];
  const field = defaults ? 'defaults' : 'models';
  const initial = defaults ? structuredClone(group.defaults ?? {}) : structuredClone(group.models ?? []);
  // A leading ! is invalid for stored headers. Keep the same marker throughout this edit.
  const keep = t.keepHeader;
  for (const entry of Array.isArray(initial) ? initial : [initial]) {
    if (entry.headers) for (const key of Object.keys(entry.headers)) entry.headers[key] = keep;
  }
  const help = fmt(defaults ? t.defaultsHelp : t.modelsHelp, keep);
  const text = await ui.editor(fmt(t.providerEditor, provider, field, help), JSON.stringify(initial, null, 2));
  if (text === undefined) return;
  let value: unknown;
  try {
    value = JSON.parse(text.trim() || (defaults ? '{}' : '[]'));
  } catch {
    throw new Error(fmt(t.invalidJson, field));
  }
  if (defaults) editDefaults(group, value, keep);
  else if (!Array.isArray(value)) throw new Error(t.invalidModels);
  else if (value.length) {
    for (const model of value) {
      if (!isObject(model) || !isObject(model.headers)) continue;
      const original = group.models?.find(m => m.id === model.id && (m.type ?? 'chat') === (model.type ?? 'chat'))?.headers;
      for (const [key, header] of Object.entries(model.headers)) {
        if (header === keep && original && Object.hasOwn(original, key)) model.headers[key] = original[key];
      }
    }
    group.models = value;
  } else {
    delete group.models;
    if (group.modelMode === 'replace') delete group.modelMode;
  }

  const next = validateConfig({...config, providers: {...config.providers, [provider]: group}});
  const warning = defaults
    ? group.defaults?.headers ? t.headersWarning : t.defaultsWarning
    : group.models ? fmt(t.modelsWarning, group.models.length, next.providers[provider].modelMode ?? 'replace') : t.restoreModels;
  if (!await ui.confirm(fmt(group[field] ? t.saveField : t.clearField, provider, field), warning)) return;
  await commit(next, 'edit');
  ui.notify(fmt(group[field] ? t.savedField : t.clearedField, provider, field), 'info');
}
