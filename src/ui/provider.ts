import type { ProviderProfiles } from '../core/types.ts';
import { isObject, validateConfig } from '../core/validation.ts';
import type { Menu } from './profiles.ts';
import { screen } from './navigation.ts';

// A leading ! is invalid for stored headers, so it cannot collide with a literal value.
const keep = '!保留原值';

function editDefaults(group: ProviderProfiles, value: unknown) {
  if (!isObject(value)) throw new Error('defaults 必须是 JSON 对象');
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
  const hint = '新 Provider 请先用 /relay add 添加线路，可先不启用';
  if (!providers.length) return ui.notify(hint, 'info');
  const provider = await ui.select(`Provider 设置 · ${hint}`, providers);
  if (!provider) return;
  return screen(m, provider, draft => editProvider(draft, provider));
}

async function editProvider({ctx:{ui},config,commit}: Menu, provider:string) {
  if (!Object.hasOwn(config.providers,provider)) return;
  const group = {...config.providers[provider]};
  const fields = ['默认配置 · defaults（api / headers / compat）', `自定义聊天模型 · models（${group.models?.length ?? 0}）`];
  const choice = await ui.select(`${provider} · 适用于该 Provider 的所有线路`, fields);
  if (!choice) return;
  const defaults = choice === fields[0];
  const field = defaults ? 'defaults' : 'models';
  const initial = defaults ? structuredClone(group.defaults ?? {}) : group.models ?? [];
  if (!Array.isArray(initial) && initial.headers) {
    for (const key of Object.keys(initial.headers)) initial.headers[key] = keep;
  }
  const help = defaults
    ? `JSON 对象，例如 {"api":"openai-completions"}；可选 headers、compat。\n请求头明文保存，${keep} 表示保留同名值。{} 清除`
    : 'JSON 数组，例如 [{"id":"chat","api":"openai-completions"}]。id 唯一；有 defaults.api 时可省略 api。\n' +
      '可选 name、reasoning、input（["text"] 或 ["text","image"]）、contextWindow、maxTokens、compat、\n' +
      'cost（含 input、output、cacheRead、cacheWrite 的对象）。[] 清除';
  const text = await ui.editor(`${provider} / ${field} · ${help}，Esc 取消`, JSON.stringify(initial, null, 2));
  if (text === undefined) return;
  let value: unknown;
  try {
    value = JSON.parse(text.trim() || (defaults ? '{}' : '[]'));
  } catch {
    throw new Error(`${field} 不是合法 JSON，未保存`);
  }
  if (defaults) editDefaults(group, value);
  else if (!Array.isArray(value)) throw new Error('models 必须是 JSON 数组');
  else if (value.length) group.models = value;
  else delete group.models;

  const next = validateConfig({...config, providers: {...config.providers, [provider]: group}});
  const action = group[field] ? '保存' : '清除';
  const warning = defaults
    ? group.defaults?.headers ? '公共请求头会发送到该 Provider 的各条线路，请确认均可信。' : '此更改会影响该 Provider 的所有线路。'
    : group.models ? `启用线路时将用这 ${group.models.length} 个聊天模型替换 Pi 原有的模型列表。` : '将恢复使用 Pi 原有的模型列表。';
  if (!await ui.confirm(`${action} ${provider} / ${field}？`, warning)) return;
  await commit(next, 'edit');
  ui.notify(`${provider}：已${action} ${field}`, 'info');
}
