import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LiveConfigPath, planNativeExport, writeNativeExport } from '../src/core/native-export.ts';
import { exportNative } from '../src/ui/native-export.ts';
import { listBackups, readBackup } from '../src/core/storage.ts';
import { setLanguage } from '../src/i18n/index.ts';

const first = {
  id: 'a', name: 'A', apiKey: 'secret-key', baseUrl: 'https://a.example/secret-path',
  headers: { 'X-Key': 'secret-header' }, compat: { chatTemplateArgs: { line: true } },
  favorite: true, note: 'secret-note', lastUsed: 100, modelMap: { a: 'secret-alias' },
};
const second = { id: 'b', name: 'B', apiKey: 'other-key', baseUrl: 'https://b.example' };
const legacy = {
  version: 1, settings: { sort: 'recent' }, providers: {
    openai: {
      current: 'a', previous: 'b', relays: [first, second],
      defaults: { api: 'openai-responses', headers: { 'x-key': 'obsolete', Extra: 'keep' }, compat: { chatTemplateArgs: { base: true } } },
      models: [{ id: 'example', reasoning: true }],
    },
    idle: { relays: [second] },
  },
};

async function temporary(t) {
  const dir = await mkdtemp(join(tmpdir(), 'pi-native-export-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function context(cwd, choices, path, confirm = true) {
  const messages = [];
  return { cwd, messages, ui: {
    select: async (title, options) => { messages.push(title, ...options); return options[choices.shift()]; },
    input: async title => { messages.push(title); return path; },
    confirm: async (title, body) => { messages.push(title, body); return confirm; },
    notify: message => messages.push(message),
  } };
}

test('current export resolves defaults, warns on v1 replacement and omissions, and never mutates profiles', () => {
  const before = structuredClone(legacy);
  const { document, warnings } = planNativeExport(legacy);
  assert.deepEqual(legacy, before);
  assert.deepEqual(JSON.parse(JSON.stringify(document)), { providers: { openai: {
    baseUrl: first.baseUrl, apiKey: first.apiKey, api: 'openai-responses',
    headers: { 'X-Key': 'secret-header', Extra: 'keep' }, compat: { chatTemplateArgs: { base: true, line: true } },
    models: [{ id: 'example', reasoning: true }],
  } } });
  assert.deepEqual(warnings.noCurrent, ['idle']);
  for (const key of ['replace', 'mapping', 'multiple', 'inheritedApi']) assert.deepEqual(warnings[key], ['openai']);
  assert.throws(() => planNativeExport(legacy, new Map([['openai', 'missing']])));
  assert.throws(() => planNativeExport(legacy, new Map([['missing', 'a']])));
});

test('v2 preserves typed models, overrides and literal environment expressions, with line precedence for chat only', () => {
  const relay = { ...first, apiKey: '$OPENAI_API_KEY', authHeader: false, api: 'openai-completions', headers: { Authorization: '$TOKEN' } };
  const group = {
    current: 'a', relays: [relay], modelMode: 'merge',
    models: [
      { id: 'same', type: 'chat', api: 'openai-responses', compat: { chatTemplateArgs: { line: false, local: true } } },
      { id: 'same', type: 'image', api: 'openai-images', output: ['image'] },
      { id: 'same', type: 'classifier', api: 'typesafe-system-one', contextWindow: 8192 },
    ],
    modelOverrides: { same: { maxTokens: 888 } },
    imageModelOverrides: { same: { output: ['image', 'text'] } },
    classifierModelOverrides: { same: { contextWindow: 1024 } },
  };
  const config = { version: 2, providers: { openai: group } };
  const { document, warnings } = planNativeExport(config);
  const output = document.providers.openai;
  assert.equal(output.apiKey, '$OPENAI_API_KEY');
  assert.equal(output.authHeader, false);
  group.providerName = 'Custom Name';
  assert.equal(planNativeExport(config).document.providers.openai.name, group.providerName);
  assert.deepEqual(output.headers, relay.headers);
  assert.equal(output.models[0].api, relay.api);
  assert.deepEqual(output.models[0].compat.chatTemplateArgs, { line: true, local: true });
  assert.deepEqual(output.models.slice(1), group.models.slice(1));
  for (const key of ['modelOverrides', 'imageModelOverrides', 'classifierModelOverrides']) assert.deepEqual(output[key], group[key]);
  assert.deepEqual(warnings.replace, []);
  assert.deepEqual(warnings.overrides, ['openai']);
  group.modelMode = 'replace';
  assert.deepEqual(planNativeExport(config).warnings.replace, ['openai']);
  delete group.modelMode;
  assert.deepEqual(planNativeExport(config).warnings.replace, []);
});

test('inherit omits dormant models but keeps overrides and reports disabled selections and catalog dependencies', () => {
  const group = {
    modelMode: 'inherit', relays: [{ ...first, disabled: true, authHeader: true }],
    models: [{ id: 'dormant', headers: { Token: 'hidden-key' } }],
    modelOverrides: { existing: { headers: { 'x-KEY': 'shadowed', Extra: '${TOKEN}' } } },
  };
  const config = { version: 2, providers: { openai: group } };
  const { document, warnings } = planNativeExport(config, new Map([['openai', first.id]]));
  for (const key of ['enable', 'dormant', 'catalog']) assert.deepEqual(warnings[key], ['openai']);
  assert.equal(document.providers.openai.authHeader, true);
  assert.deepEqual(document.providers.openai.modelOverrides.existing.headers, { Extra: '${TOKEN}' });
  assert.doesNotMatch(JSON.stringify(document), /dormant|hidden-key|shadowed|disabled|modelMode/);
});

test('reports unsupported display metadata and preserves classifier-specific line settings', () => {
  const group = {
    current: 'a', relays: [{ ...first, compat: { supportsTools: true, sendImageOptInHeader: true } }],
    models: [{ type: 'classifier', id: 'check', api: 'typesafe-system-one', contextWindow: 512,
      rank: 0, label: 'local', headers: { 'x-key': 'shadowed', Extra: '$VAR' }, compat: { sendImageOptInHeader: false } }],
    classifierModelOverrides: { check: { compat: { sendImageOptInHeader: false } } },
  };
  const { document, warnings } = planNativeExport({ version: 2, providers: { custom: group } });
  assert.deepEqual(warnings.metadata, ['custom']);
  const { models, classifierModelOverrides } = document.providers.custom;
  assert.doesNotMatch(JSON.stringify(models), /rank|label|shadowed|supportsTools/);
  assert.deepEqual(models[0].headers, { Extra: '$VAR' });
  assert.deepEqual(models[0].compat, { sendImageOptInHeader: true });
  assert.deepEqual(classifierModelOverrides.check.compat, models[0].compat);
});

test('exclusive private output never installs live files, even through a directory alias', async t => {
  const dir = await temporary(t);
  const original = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = dir;
  t.after(() => {
    if (original === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = original;
  });
  const { document } = planNativeExport(legacy);
  const path = join(dir, 'models.export.json');
  await writeNativeExport(path, document);
  if (process.platform !== 'win32') assert.equal((await stat(path)).mode & 0o777, 0o600);
  await assert.rejects(writeNativeExport(path, { providers: {} }), { code: 'EEXIST' });
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), JSON.parse(JSON.stringify(document)));
  const alias = join(dir, 'alias');
  await symlink(dir, alias, 'junction');
  for (const name of ['models.json', 'auth.json', 'relay-profiles.json']) {
    await assert.rejects(writeNativeExport(join(alias, name), document), LiveConfigPath);
  }
  assert.deepEqual((await readdir(dir)).sort(), ['alias', 'models.export.json']);
});

test('English preview lists losses without credentials, cancellation and validation errors never write', async t => {
  setLanguage('en');
  t.after(() => setLanguage());
  const dir = await temporary(t);
  const ctx = context(dir, [0], 'preview.json', false);
  await exportNative(ctx, legacy);
  const preview = ctx.messages.join('\n');
  for (const text of [/plain text/, /replace/, /modelMap/, /Multiple relays/, /idle/]) assert.match(preview, text);
  assert.doesNotMatch(preview, /secret-|other-key|a\.example|\p{Script=Han}/u);
  const invalid = structuredClone(legacy);
  invalid.providers.openai.relays[0].apiKey = '!secret-command';
  const failure = context(dir, [0], 'invalid.json');
  await exportNative(failure, invalid);
  assert.match(failure.messages.at(-1), /Export failed/);
  assert.doesNotMatch(failure.messages.join('\n'), /secret-/);
  assert.deepEqual(await readdir(dir), []);
});

test('手选每组至多一条线路，拒绝冲突、不自动切换，取消后不写入', async t => {
  const dir = await temporary(t);
  const original = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = await temporary(t);
  t.after(() => {
    if (original === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = original;
  });
  const path = join(dir, 'selected.json');
  const ctx = context(dir, [1, 0, 1, 0, 1, 2, 3], 'selected.json');
  await exportNative(ctx, legacy);
  const [snapshot] = await listBackups();
  assert.match(snapshot, /-export\.json$/);
  assert.deepEqual(await readBackup(snapshot), legacy);
  const text = await readFile(path, 'utf8');
  const { providers } = JSON.parse(text);
  assert.deepEqual(Object.keys(providers), ['openai', 'idle']);
  assert.equal(providers.openai.apiKey, 'other-key');
  assert.doesNotMatch(text, /secret-/);
  assert.match(ctx.messages.join('\n'), /只能保存一条线路/);
  assert.match(ctx.messages.join('\n'), /明文/);
  assert.doesNotMatch(ctx.messages.join('\n'), /secret-|other-key|a\.example/);
  await writeFile(path, 'existing');
  await exportNative(context(dir, [0], path), legacy);
  assert.equal(await readFile(path, 'utf8'), 'existing');
  await exportNative(context(dir, [1, 1], 'cancel.json'), legacy);
  await exportNative(context(dir, [0], 'empty.json'), { version: 1, providers: { idle: legacy.providers.idle } });
  assert.deepEqual(await readdir(dir), ['selected.json']);
});
