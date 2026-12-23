import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { InvalidModelsFile, planMigration } from '../src/core/migration.ts';
import { registration, withBaseline } from '../src/core/registration.ts';
import { makeCommit } from '../src/core/runtime.ts';
import { listBackups, loadConfig, readBackup } from '../src/core/storage.ts';
import { resolveRelay } from '../src/core/provider.ts';
import { validateConfig } from '../src/core/validation.ts';
import { migrate } from '../src/ui/migration.ts';
import { menu } from '../src/ui/menu.ts';
import { setLanguage } from '../src/i18n/index.ts';

const empty = { version: 1, providers: {} };
const site = { apiKey: '$RELAY_TEST_KEY', baseUrl: 'https://example.test/private-path' };
const custom = { ...site, api: 'openai-completions', models: [{ id: 'one' }] };
const checks = { baseline: () => [], higherAuth: () => false, registered: () => false };
const source = providers => JSON.stringify({ providers });

test('migration is additive, idempotent, activates all compatible providers and preserves v1 replacement', () => {
  const old = { ...site, apiKey: 'old', id: 'r', name: 'old' };
  const config = { version: 1, settings: { sort: 'original' }, providers: {
    old: { relays: [old], current: 'r', models: [{ id: 'one', api: custom.api }] },
  } };
  const before = structuredClone(config);
  const input = source({ old: custom, a: custom, b: { ...custom, authHeader: false, name: 'B' } });
  const { added, next, skipped } = planMigration(config, input, checks);
  assert.deepEqual(config, before);
  assert.deepEqual(added, ['a', 'b']);
  assert.deepEqual(skipped, [{ provider: 'old', reason: 'conflict' }]);
  assert.deepEqual(validateConfig(next), next);
  assert.equal(next.version, 2);
  assert.deepEqual(next.settings, config.settings);
  assert.deepEqual(next.providers.old, { ...config.providers.old, modelMode: 'replace' });
  assert.equal(next.providers.b.relays[0].authHeader, false);
  for (const p of added) {
    const group = next.providers[p];
    assert.equal(group.modelMode, 'merge');
    assert.match(group.current, /^[a-f0-9-]{36}$/);
    assert.equal(group.current, group.relays[0].id);
  }
  assert.notEqual(next.providers.a.current, next.providers.b.current);
  delete next.providers.a.current;
  const repeat = planMigration(next, input, { ...checks, registered: () => true });
  assert.deepEqual(repeat.added, []);
  assert.deepEqual(repeat.next, next);
  assert.deepEqual(repeat.skipped.map(s => s.reason), ['conflict', 'unchanged', 'unchanged']);
});

test('never partially migrates a provider, executes commands, or trusts source-only models', () => {
  const cases = {
    unknown: { ...custom, extra: 'private' }, oauth: { ...custom, oauth: 'radius' },
    incomplete: site, key: { ...site, apiKey: null }, url: { ...custom, baseUrl: 'https://user:pass@host' },
    invalidModel: { ...custom, models: [{ id: 'one' }, { id: 'two', extra: true }] },
    invalidOverride: { ...custom, modelOverrides: { one: { extra: true } } },
    api: { ...custom, models: [{ id: 'one' }, { type: 'image', id: 'img' }] },
    endpoint: { ...custom, models: [{ id: 'one', baseUrl: 'https://other.test' }] },
    shell: { ...custom, apiKey: '!secret' }, header: { ...custom, headers: { x: ' !secret' } },
    model: { ...custom, models: [{ id: 'one', headers: { x: '!secret' } }] },
    patch: { ...custom, imageModelOverrides: { img: { headers: { x: '!secret' } } } },
    auth: custom, plugin: custom, error: custom, good: custom,
  };
  const plan = planMigration(empty, source(cases), {
    ...checks, higherAuth: p => p === 'auth', registered: p => p === 'plugin',
    baseline(p) { if (p === 'error') throw Error('private'); return []; },
  });
  assert.deepEqual(plan.added, ['good']);
  assert.deepEqual(Object.keys(plan.next.providers), ['good']);
  assert.deepEqual(plan.skipped.map(s => s.reason), ['unsupported', 'oauth', 'noModels', 'key', 'url',
    'invalid', 'invalid', 'noApi', 'modelUrl', 'command', 'command', 'command', 'command', 'higherAuth', 'extension', 'unverified']);
  assert.doesNotMatch(JSON.stringify(plan.skipped), /private|secret/);
});

test('ambiguous providers are isolated; malformed roots fail without leaking input', () => {
  const input = `{"providers":{"a":{},"\\u0061":{},"b":{"headers":{"k":"x","k":"y"}},"c":${JSON.stringify(custom)}}}`;
  const plan = planMigration(empty, input, checks);
  assert.deepEqual(plan.added, ['c']);
  assert.deepEqual(plan.skipped.map(s => s.reason), ['duplicateField', 'duplicateField']);
  for (const raw of ['{"secret":', '{}', '{"providers":[]}', '{"providers":{},"providers":{}}', '{"providers":{},"extra":0}']) {
    assert.throws(() => planMigration(empty, raw, checks), InvalidModelsFile);
  }
});

test('rejects provider/model header conflicts and preserves native built-in APIs', () => {
  const baseline = () => [{ id: 'builtin', api: 'openai-responses' }];
  const headers = { 'X-Site': 'site-value' };
  const plan = planMigration(empty, source({
    a: { ...custom, headers, modelOverrides: { one: { headers: { 'x-site': 'model-value' } } } },
    b: custom,
  }), { ...checks, baseline });
  assert.deepEqual(plan.skipped, [{ provider: 'a', reason: 'headerConflict' }]);
  assert.equal(plan.next.providers.b.defaults, undefined);
  assert.equal(plan.next.providers.b.models[0].api, custom.api);
});

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'relay-migrate-'));
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = dir;
  setLanguage('en');
  t.after(async () => {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    setLanguage();
    await rm(dir, { recursive: true, force: true });
  });
  const confirms = [], notices = [], commits = [];
  const ctx = {
    ui: { confirm: async (...args) => { confirms.push(args); return true; }, notify: (...args) => notices.push(args) },
    modelRegistry: { getProviderAuthStatus: p => ({ source: p === 'blocked' ? 'stored' : 'env' }) },
  };
  return { ctx, path: join(dir, 'models.json'), confirms, notices, commits, commit: async (...args) => { commits.push(args); } };
}

test('one redacted preview, one transaction, typed models and overrides register without models.json', async t => {
  const { ctx, path, confirms, notices, commits, commit } = await fixture(t);
  const block = {
    ...custom, authHeader: true, headers: { 'X-Relay': 'header-secret' }, compat: { supportsStore: false },
    name: 'Independent display name',
    models: [
      { id: 'same', api: 'openai-responses', headers: { X: '${RELAY_HEADER}' }, compat: { supportsStore: true } },
      { id: 'same', type: 'image', api: 'openrouter-images' },
      { id: 'same', type: 'classifier', api: 'typesafe-system-one', contextWindow: 512 },
    ],
    modelOverrides: { same: { maxTokens: 101 } }, imageModelOverrides: { same: { name: 'Picture' } },
    classifierModelOverrides: { same: { contextWindow: 2048 } },
  };
  const input = source({ independent: block, blocked: custom, openai: { ...site, apiKey: '${OTHER_KEY}' },
    unsafe: { ...custom, baseUrl: 'http://localhost:8080/private-path', apiKey: 'literal-secret' } });
  await writeFile(path, input);
  await migrate(ctx, empty, commit);
  assert.equal(await readFile(path, 'utf8'), input);
  assert.equal(confirms.length, 1);
  assert.equal(commits.length, 1);
  const [[config, reason]] = commits;
  assert.equal(reason, 'migration');
  assert.deepEqual(Object.keys(config.providers), ['independent', 'openai', 'unsafe']);
  assert.equal(config.providers.openai.relays[0].apiKey, '${OTHER_KEY}');
  assert.match(confirms[0][1], /HTTP transmits/);
  assert.match(notices[0][0], /blocked: higher-priority/);
  assert.doesNotMatch(JSON.stringify([notices, confirms]), /secret|private-path|RELAY_|OTHER_KEY/);
  await migrate(ctx, config, commit);
  assert.equal(confirms.length, 1);
  assert.equal(commits.length, 1);
  await rm(path);
  await withBaseline(registry => {
    const group = config.providers.independent;
    const result = registration(registry, 'independent', group, resolveRelay(group, group.relays[0]));
    assert.equal(result.apiKey, site.apiKey);
    assert.equal(result.name, block.name);
    assert.equal(result.authHeader, true);
    assert.deepEqual(result.headers, block.headers);
    assert.equal(result.models[0].headers.X, '${RELAY_HEADER}');
    registry.registerProvider('independent', result);
    const chat = registry.find('independent', 'same');
    assert.equal(chat.api, 'openai-responses');
    assert.equal(chat.compat.supportsStore, true);
    assert.equal(chat.maxTokens, 101);
    assert.equal(registry.findOfType('image', 'independent', 'same').name, 'Picture');
    assert.equal(registry.findOfType('classifier', 'independent', 'same').contextWindow, 2048);
  });
});

test('missing, malformed, cancel and commit failures never expose values or report success', async t => {
  const { ctx, path, notices, commits, commit } = await fixture(t);
  setLanguage('zh-CN');
  await migrate(ctx, empty, commit);
  assert.match(notices.at(-1)[0], /未找到/);
  await writeFile(path, '{"providers": {"key": secret');
  await migrate(ctx, empty, commit);
  assert.match(notices.at(-1)[0], /无效/);
  await writeFile(path, source({ eligible: custom }));
  ctx.ui.confirm = async () => false;
  await migrate(ctx, empty, commit);
  assert.equal(commits.length, 0);
  ctx.ui.confirm = async () => true;
  await migrate(ctx, empty, async () => { throw Error('secret'); });
  assert.match(notices.at(-1)[0], /未完成/);
  assert.doesNotMatch(JSON.stringify(notices), /secret|迁移完成/);
});

test('real Pi native provider, HTTP confirmation, transaction backup and clean restart agree', async t => {
  const { ModelRuntime, ModelRegistry } = await import('@earendil-works/pi-coding-agent');
  const { InMemoryCredentialStore } = await import('@earendil-works/pi-ai');
  const { ctx, path, confirms, notices } = await fixture(t);
  const input = source({ example: { ...custom, apiKey: 'test-key', baseUrl: 'http://localhost:8080/private-path',
    headers: { 'X-Site': 'test-header' }, modelOverrides: { one: { maxTokens: 123 } } } });
  await writeFile(path, input);
  const native = await ModelRuntime.create({ modelsPath: path, credentials: new InMemoryCredentialStore(), allowModelNetwork: false });
  t.after(() => native.dispose());
  const registry = new ModelRegistry(native);
  const original = registry.find('example', 'one');
  assert.equal(original.maxTokens, 123);
  ctx.modelRegistry = registry;
  ctx.ui.setStatus = () => {};
  ctx.isIdle = () => true;
  const runtime = { active: new Map(), previous: new Map(), pi: registry };
  await migrate(ctx, empty, makeCommit(runtime, ctx, empty));
  assert.equal(confirms.length, 1);
  assert.doesNotMatch(JSON.stringify([confirms, notices]), /test-key|test-header|private-path/);
  assert.equal(await readFile(path, 'utf8'), input);
  const saved = await loadConfig();
  assert.equal(saved.version, 2);
  const backups = await listBackups();
  assert.equal(backups.length, 1);
  assert.match(backups[0], /-migration\.json$/);
  assert.deepEqual(await readBackup(backups[0]), empty);
  const group = saved.providers.example;
  assert.equal(runtime.active.get('example').id, group.current);
  await migrate(ctx, saved, makeCommit(runtime, ctx, saved));
  assert.equal(confirms.length, 1);
  assert.deepEqual(await listBackups(), backups);
  await rm(path);
  await withBaseline(clean => {
    assert.equal(clean.find('example', 'one'), undefined);
    clean.registerProvider('example', registration(clean, 'example', group, resolveRelay(group, group.relays[0])));
    const model = clean.find('example', 'one');
    for (const field of ['id', 'name', 'api', 'baseUrl', 'contextWindow', 'maxTokens', 'cost', 'input']) {
      assert.deepEqual(model[field], original[field]);
    }
  });
  await writeFile(path, input);
  await menu({ctx, config:saved, active:runtime.active, commit:makeCommit(runtime,ctx,saved)}, 'undo');
  assert.deepEqual(await loadConfig(), empty);
  assert.equal(runtime.active.size, 0);
  assert.equal(await readFile(path,'utf8'), input);
  assert.deepEqual(await readBackup((await listBackups())[0]), saved);
});
