import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { saveResults, targets } from '../src/diagnostics/cache.ts';
import { diagnostics, latencyLabels } from '../src/diagnostics/index.ts';
import { language, setLanguage } from '../src/i18n/index.ts';

async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), 'relay-i18n-diagnostics-'));
  const previous = process.env.PI_CODING_AGENT_DIR;
  const originalLanguage = language();
  process.env.PI_CODING_AGENT_DIR = dir;
  setLanguage('en');
  t.after(async () => {
    setLanguage(originalLanguage);
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    await rm(dir, { recursive: true, force: true });
  });
  const relay = { id: 'a', name: '线路 $& {1}', baseUrl: 'http://127.0.0.1:1/v1', apiKey: 'dummy-key' };
  const config = { version: 1, providers: { p: { relays: [relay, { ...relay, id: 'b', name: 'B' }] } } };
  return { config, cache: join(dir, 'relay-diagnostics.json') };
}

test('English batch and model prompts keep user data and require separate key and cost consent', async t => {
  const { config } = await setup(t);
  const models = [{ id: '测试', api: 'openai-responses' }, { id: 'other', api: 'openai-completions' }];
  const steps = [
    [/Manual diagnostics/, 'Minimal model request'],
    [/Choose diagnostic scope/, 'Select multiple'],
    [/Select relays to test/, '1. p / 线路 $& {1}'],
    [/Select relays to test/, 'Done (1)'],
    [/p: Choose a model/, '测试 (openai-responses)'],
  ];
  const confirmations = [];
  const ui = {
    select(title, options) {
      const [prompt, choice] = steps.shift();
      assert.match(title, prompt);
      const option = options.find(value => value.includes(choice));
      assert.ok(option, choice);
      return option;
    },
    confirm(title, body) {
      confirmations.push({ title, body });
      return confirmations.length === 1;
    },
  };
  await diagnostics({ ui, modelRegistry: { getModelsOfType: () => models } }, config);
  assert.equal(steps.length, 0);
  assert.equal(confirmations.length, 2);
  assert.match(confirmations[0].title, /API key and custom headers/);
  assert.match(confirmations[0].body, /plain HTTP/);
  assert.match(confirmations[0].body, /No session content.*redirects/);
  assert.match(confirmations[1].title, /charges/);
  assert.match(confirmations[1].body, /“Hi” request.*1 total/);
  assert.ok(confirmations[1].body.includes('线路 $& {1} → http://127.0.0.1:1 · openai-responses · 测试'));
  assert.doesNotMatch(JSON.stringify(confirmations), /dummy-key/);
});

test('existing success and error cache entries follow the current language without a rewrite', async t => {
  const { config, cache } = await setup(t);
  setLanguage('zh-CN');
  const [a, b] = targets(config);
  const at = Date.now();
  await saveResults(config, new Map([
    [a, { mode: 'network', outcome: 'ok', ms: 17, at }],
    [b, { mode: 'auth', outcome: 'denied', ms: 9, at }],
  ]));
  const raw = await readFile(cache, 'utf8');
  const labels = async () => [...(await latencyLabels(config)).values()];
  const zh = ['网络 17ms', '模型列表 鉴权或权限失败'];
  assert.deepEqual(await labels(), zh);
  setLanguage('en');
  assert.deepEqual(await labels(), ['Network 17ms', 'Model list Authentication or authorization failed']);
  setLanguage('zh-CN');
  assert.deepEqual(await labels(), zh);
  assert.equal(await readFile(cache, 'utf8'), raw);
});

test('English diagnostics report unavailable relays and unsupported protocols without sending requests', async t => {
  const { config } = await setup(t);
  config.providers.p.relays[0].api = 'google-vertex';
  const notices = [];
  const ui = {
    select: (_, options) => options.find(value => value.startsWith('Authentication')),
    notify: (text, level) => notices.push({ text, level }),
  };
  await diagnostics({ ui }, config, 'p', 'missing');
  await diagnostics({ ui }, config, 'p', 'a');
  assert.match(notices[0].text, /No enabled relays/);
  assert.equal(notices[1].level, 'warning');
  assert.match(notices[1].text, /Model list diagnostics.*Only the list endpoint/);
  assert.ok(notices[1].text.endsWith('p / 线路 $& {1}: Unsupported protocol'));
  assert.equal((await latencyLabels(config)).get('p:a'), 'Model list Unsupported protocol');
});
