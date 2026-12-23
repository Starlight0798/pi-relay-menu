import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { saveResults, targets } from '../src/diagnostics/cache.ts';
import { latencyLabels } from '../src/diagnostics/index.ts';
import { language, setLanguage } from '../src/i18n/index.ts';

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'relay-availability-'));
  const previous = process.env.PI_CODING_AGENT_DIR;
  const locale = language();
  process.env.PI_CODING_AGENT_DIR = dir;
  setLanguage('en');
  t.after(async () => {
    setLanguage(locale);
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    await rm(dir, { recursive: true, force: true });
  });
  const relay = { id: 'r', name: 'Dummy', baseUrl: 'https://dummy.invalid', apiKey: 'dummy-key' };
  const defaults = { api: 'openai-responses', headers: { 'X-Test': 'dummy-header' } };
  const config = { version: 1, providers: { p: { defaults, relays: [relay] } } };
  const cache = join(dir, 'relay-diagnostics.json');
  const start = Date.now() - 10000;
  const label = async () => (await latencyLabels(config)).get('p:r');
  const save = (mode, outcome, offset) => saveResults(config, new Map([
    [targets(config)[0], { mode, outcome, at: start + offset, ms: 17 }],
  ]));
  return { cache, label, save, relay, defaults };
}

test('each probe has its own latest result; weaker success cannot clear stronger failure', async t => {
  const { label, save } = await fixture(t);
  assert.equal(await label(), 'Untested');
  await save('network', 'ok', 1);
  assert.equal(await label(), 'Network 17ms');
  await save('auth', 'ok', 2);
  assert.equal(await label(), 'Model list 17ms');
  await save('model', 'denied', 3);
  await save('auth', 'ok', 4);
  await save('network', 'ok', 5);
  await save('model', 'ok', 2);
  assert.equal(await label(), 'Model Auth denied');
  setLanguage('zh-CN');
  assert.equal(await label(), '模型请求 鉴权或权限失败');
  await save('model', 'ok', 6);
  assert.equal(await label(), '模型请求 17ms');
  await save('network', 'timeout', 7);
  assert.equal(await label(), '网络 超时');
  await save('auth', 'denied', 8);
  await save('network', 'ok', 9);
  assert.equal(await label(), '模型列表 鉴权或权限失败');
});

test('legacy entries survive another mode; expiration and future timestamps are per mode', async t => {
  const { cache, label, save } = await fixture(t);
  await save('model', 'timeout', 1);
  const [[key, result]] = Object.entries(JSON.parse(await readFile(cache, 'utf8')));
  await writeFile(cache, JSON.stringify({ [key.slice(0, 64)]: result }));
  await save('network', 'ok', 2);
  assert.equal(await label(), 'Model Timeout');
  const entries = JSON.parse(await readFile(cache, 'utf8'));
  entries[key].at = Date.now() - 15 * 60 * 1000;
  await writeFile(cache, JSON.stringify(entries));
  assert.equal(await label(), 'Network 17ms');
  for (const item of Object.values(entries)) item.at = Date.now() + 60000;
  await writeFile(cache, JSON.stringify(entries));
  assert.equal(await label(), 'Untested');
});

test('changing a key or inherited header invalidates every mode without persisting secrets', async t => {
  const { cache, label, save, relay, defaults } = await fixture(t);
  await save('network', 'ok', 1);
  await save('model', 'ok', 2);
  assert.equal(await label(), 'Model 17ms');
  relay.apiKey = 'dummy-replacement';
  assert.equal(await label(), 'Untested');
  await save('auth', 'credentials', 3);
  assert.equal(await label(), 'Model list Unsupported key/header');
  defaults.headers['X-Test'] = 'dummy-new-header';
  assert.equal(await label(), 'Untested');
  assert.doesNotMatch(await readFile(cache, 'utf8'), /dummy|X-Test|https:/i);
});
