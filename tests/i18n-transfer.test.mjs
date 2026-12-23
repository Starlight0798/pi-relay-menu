import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { planImport, restoreConfig } from '../src/core/transfer.ts';
import { setLanguage } from '../src/i18n/index.ts';
import { sites } from '../src/ui/sites.ts';
import { backups, transfer } from '../src/ui/transfer.ts';

const empty = { version: 1, providers: {} };
const relay = { id: 'demo', name: '示例', baseUrl: 'https://demo.example/v1', apiKey: 'dummy-key' };
const config = { version: 1, providers: { demo: { current: relay.id, relays: [relay] } } };

test.beforeEach(() => setLanguage('en'));
test.afterEach(() => setLanguage('zh-CN'));

test('site actions switch languages in session and preserve relay names and paths', async () => {
  const messages = [];
  const steps = [0, 'Change site address', 'Select all', 'Confirm selection (1)'];
  const ctx = { ui: {
    notify: message => messages.push(message),
    select(title, options) {
      messages.push(title, ...options);
      const step = steps.shift();
      if (typeof step === 'number') return options[step];
      assert.ok(options.includes(step));
      return step;
    },
    input: () => 'https://new.example',
    confirm(title, body) { messages.push(title, body); return true; },
  } };
  setLanguage('zh-CN');
  await sites(ctx, empty, new Map(), assert.fail);
  assert.equal(messages.pop(), '尚未配置中转站');
  setLanguage('en');
  const next = structuredClone(config);
  await sites(ctx, next, new Map([['demo', relay]]), (saved, reason) => {
    assert.equal(reason, 'edit');
    assert.equal(saved.providers.demo.relays[0].baseUrl, 'https://new.example/v1');
  });
  assert.match(messages.join('\n'), /1 relay · demo \(active in this session\)/);
  assert.match(messages.join('\n'), /示例 \(demo\) Active in this session Selected/);
  assert.match(messages.join('\n'), /API key and headers to https:\/\/new.example/);
  assert.doesNotMatch(messages.join('\n'), /dummy-key/);
  assert.equal(messages.at(-1), 'Completed: Change site address (1 relay)');
});

test('English import preview and errors do not reveal credentials', async () => {
  const messages = [];
  const ctx = { ui: {
    select(title, options) { messages.push(title); return options[1]; },
    editor: () => JSON.stringify(config),
    confirm(title, body) { messages.push(title, body); return true; },
    notify: message => messages.push(message),
  } };
  await transfer(ctx, empty, (saved, reason) => {
    assert.equal(reason, 'import');
    assert.deepEqual(saved.providers.demo.relays, [relay]);
  });
  assert.deepEqual(messages.slice(0, 2), ['Import / Export', 'Import preview']);
  assert.match(messages[2], /New sites: 1. New relays: 1/);
  assert.match(messages[2], /stored in plain text/);
  assert.match(messages.at(-1), /Configuration imported/);
  ctx.ui.editor = () => '{"apiKey":"dummy-key"';
  await transfer(ctx, empty, assert.fail);
  assert.match(messages.at(-1), /^Import failed:/);
  assert.doesNotMatch(messages.join('\n'), /dummy-key/);
  await assert.rejects(planImport(empty, ctx.ui.editor(), assert.fail), error =>
    error.message.startsWith('Import failed:') && !error.message.includes('dummy-key'));
  const unsafe = structuredClone(config);
  unsafe.providers.demo.relays[0].apiKey = 'DUMMY_KEY';
  assert.throws(() => restoreConfig(unsafe), /Cannot safely restore/);
});

test('English export warnings distinguish plain text from redacted data', async () => {
  const warnings = [];
  const choices = [2, 4];
  const ctx = { ui: {
    select: (_, options) => options[choices.shift()],
    input: () => 'dummy.json',
    confirm(title, body) { warnings.push([title, body]); return false; },
  } };
  await transfer(ctx, config, assert.fail);
  await transfer(ctx, config, assert.fail);
  assert.equal(warnings[0][0], 'Full export');
  assert.match(warnings[0][1], /plain text/);
  assert.match(warnings[1][1], /cannot be used for recovery/);
});

test('backup labels use English dates and restore warnings', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'relay-i18n-'));
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = dir;
  t.after(async () => {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    await rm(dir, { recursive: true, force: true });
  });
  const prompts = [];
  const ctx = { ui: {
    select: (_, options) => options.at(-1),
    confirm(title, body) { prompts.push([title, body]); return prompts.length === 1; },
    notify: () => {},
  } };
  await backups(ctx, config, assert.fail);
  await backups(ctx, empty, assert.fail);
  assert.equal(prompts[0][0], 'Create a backup manually');
  const [title, body] = prompts[1];
  assert.equal(title, 'Restore this backup?');
  const [date, file] = body.split('\n')[0].split(' · ');
  assert.equal(date, new Date(Number(file.split('-')[0])).toLocaleString('en'));
  assert.match(body, /providers: 1, relays: 1/);
  assert.match(body, /plain text/);
  assert.doesNotMatch(body, /dummy-key/);
});
