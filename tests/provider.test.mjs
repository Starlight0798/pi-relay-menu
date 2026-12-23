import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { initialize, makeCommit } from '../src/core/runtime.ts';
import { loadConfig, transact } from '../src/core/storage.ts';
import { validateConfig } from '../src/core/validation.ts';
import { targets } from '../src/diagnostics/cache.ts';

function fixture() {
  return { version: 1, providers: { sample: {
    defaults: { api: 'openai-completions', headers: { 'User-Agent': 'parent' },
      compat: { chatTemplateArgs: { a: 1, b: 2 }, supportsStore: true } },
    models: [{ id: 'flash', thinkingLevelMap: { low: 'low', high: null },
      compat: { chatTemplateArgs: { b: 3, c: 4 } } }], current: 'a', relays: [
      { id: 'a', name: 'a', baseUrl: 'https://a.invalid', apiKey: 'key-a',
        headers: { 'user-agent': 'child' }, compat: { chatTemplateArgs: { c: 5 }, supportsStore: false } },
      { id: 'b', name: 'b', baseUrl: 'https://b.invalid', apiKey: 'key-b' },
    ],
  } } };
}

async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), 'pi-test-'));
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = dir;
  t.after(async () => {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    await rm(dir, { recursive: true, force: true });
  });
  await transact(await loadConfig(), fixture(), undefined, noop);
}
const noop = async () => async () => {};

test('provider validation rejects ambiguous IDs, unsupported fields, invalid limits and dynamic headers', () => {
  const config = fixture();
  const g = config.providers.sample;
  for (const bad of [ { id: 'flash', baseUrl: 'https://other.invalid' }, { id: 'flash', maxTokens: -1 },
    { id: 'flash', cost: {} }, { id: 'flash', thinkingLevelMap: { low: {} } }, { id: 'flash', input: ['bad'] } ]) {
    g.models = [bad];
    assert.throws(() => validateConfig(config));
  }
  g.models = [{ id: 'same' }, { id: 'same' }];
  assert.throws(() => validateConfig(config));
  delete g.models;
  g.defaults.headers = { test: '!command' };
  assert.throws(() => validateConfig(config));
});

test('effective model and header overrides follow the active relay and provider edits; never flatten on disk', async t => {
  await setup(t);
  let registration;
  const pi = { on() {}, registerProvider(_, cfg) { registration = cfg; }, unregisterProvider() { registration = undefined; }, setModel: async () => true };
  const ctx = { isIdle: () => true, ui: { setStatus() {} }, model: { provider: 'sample', id: 'flash' }, modelRegistry: {
    getRegisteredProviderConfig: () => registration, find: () => ({ ...ctx.model, baseUrl: registration.baseUrl }),
  } };
  const runtime = await initialize(pi);
  const base = await loadConfig();
  assert.deepEqual(registration.models[0].compat.chatTemplateArgs, { a: 1, b: 3, c: 5 });
  assert.equal(registration.models[0].compat.supportsStore, false);
  assert.deepEqual(registration.headers, { 'user-agent': 'child' });
  const [a,b] = targets(base);
  assert.deepEqual(a.relay.catalog, registration.models);
  assert.deepEqual(b.relay.headers, { 'User-Agent': 'parent' });
  const next = structuredClone(base);
  next.providers.sample.current = 'b';
  await makeCommit(runtime, ctx, base)(next, 'edit');
  assert.deepEqual(registration.models[0].compat.chatTemplateArgs, { a: 1, b: 3, c: 4 });
  assert.equal(registration.models[0].compat.supportsStore, true);
  assert.equal(registration.apiKey, 'key-b');
  const edited = structuredClone(next);
  edited.providers.sample.defaults.headers['User-Agent'] = 'edited';
  await makeCommit(runtime, ctx, next)(edited, 'edit');
  assert.deepEqual(registration.headers, { 'User-Agent': 'edited' });
  const deleted = structuredClone(edited);
  delete deleted.providers.sample.models;
  await assert.rejects(makeCommit(runtime, ctx, edited)(deleted, 'edit'), /先用 \/model/);
  assert.deepEqual(await loadConfig(), edited);
});

test('different processes can edit a relay and shared defaults independently but not clobber shared edits', async t => {
  await setup(t);
  const base = await loadConfig(), a = structuredClone(base), b = structuredClone(base), c = structuredClone(base);
  a.providers.sample.relays[0].note = 'other';
  b.providers.sample.defaults.api = 'openai-responses';
  c.providers.sample.defaults.api = 'anthropic-messages';
  await transact(base, a, 'edit', noop);
  await transact(base, b, 'edit', noop);
  await assert.rejects(transact(base, c, 'edit', noop));
  const g = (await loadConfig()).providers.sample;
  assert.equal(g.defaults.api, 'openai-responses');
  assert.equal(g.relays[0].note, 'other');
});
