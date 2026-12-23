import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import extension from './index.ts';

async function fixture(t, baseUrl = 'https://a.example/v1') {
  const dir = await mkdtemp(join(tmpdir(), 'relay-menu-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = dir;
  t.after(() => {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
  });
  const path = join(dir, 'relay-profiles.json');
  const relays = [
    { id: 'a', name: 'A', apiKey: 'test-a', baseUrl, modelMap: { 'gpt-4o': 'vendor/a' } },
    { id: 'b', name: 'B', apiKey: 'test-b', baseUrl: 'https://b.example/v1' },
  ];
  await writeFile(path, JSON.stringify({ version: 1, providers: { openai: { current: 'a', relays } } }));
  return { dir, path, baseUrl };
}

test('menu, switching, request isolation, persistence and removal', async (t) => {
  const { path, baseUrl } = await fixture(t);
  let command, hook, registered, selections, input;
  const pi = {
    on(event, handler) { if (event === 'before_provider_request') hook = handler; },
    registerCommand(_, options) { command = options.handler; },
    registerShortcut() {},
    unregisterProvider() { registered = undefined; },
    registerProvider(_, config) { registered = config; },
    setModel(model) { ctx.model = model; return true; },
  };
  const ctx = {
    isIdle: () => true,
    model: { id: 'gpt-4o', provider: 'openai', baseUrl },
    modelRegistry: {
      getAll: () => [ctx.model],
      find: (provider, id) => ({ provider, id, baseUrl: registered.baseUrl }),
    },
    ui: {
      select: (_, options) => options[selections.shift()], input: () => input,
      confirm: () => true, setStatus() {},
      notify(message, level) { if (level === 'error') assert.fail(message); },
    },
  };
  await extension(pi);
  const payload = Object.freeze({ model: 'gpt-4o', stream: true });
  const send = () => hook({ payload }, ctx) ?? payload;
  assert.deepEqual(send(), { ...payload, model: 'vendor/a' });
  for (const model of [{ provider: 'else' }, { baseUrl: 'else' }, { id: 'else' }]) {
    assert.equal(hook({ payload }, { model: { ...ctx.model, ...model } }), undefined);
  }
  for (const body of [null, {}, { model: 'rewritten' }]) assert.equal(hook({ payload: body }, ctx), undefined);
  const map = async (target) => {
    selections = [1, 0]; input = target;
    await command('map', ctx);
  };
  await map('vendor/b');
  assert.equal(send().model, 'vendor/a');
  selections = [1];
  await command('', ctx);
  assert.equal(registered.apiKey, 'test-b');
  assert.equal(registered.models, undefined);
  assert.equal(send().model, 'vendor/b');
  await map('vendor/b2');
  assert.equal(send().model, 'vendor/b2');
  await extension(pi);
  assert.equal(send().model, 'vendor/b2');
  await map(undefined);
  assert.equal(send().model, 'vendor/b2');
  await map('');
  assert.equal(send(), payload);
  const group = JSON.parse(await readFile(path, 'utf8')).providers.openai;
  assert.equal(group.current, 'b');
  assert.equal(group.relays[1].modelMap, undefined);
  assert.equal(group.relays[0].modelMap['gpt-4o'], 'vendor/a');
  selections = [0];
  await command('', ctx);
  assert.equal(send().model, 'vendor/a');
  selections = [0];
  await command('remove', ctx);
  assert.equal(registered, undefined);
  assert.equal(send(), payload);
});

test('invalid modelMap reports an error without discarding profiles', async (t) => {
  const { path } = await fixture(t);
  const config = JSON.parse(await readFile(path, 'utf8'));
  config.providers.openai.relays[0].modelMap = { 'gpt-4o': '  ' };
  await writeFile(path, JSON.stringify(config));
  let command, message;
  await extension({
    on() {}, registerShortcut() {}, registerCommand(_, options) { command = options.handler; },
  });
  await command('map', { isIdle: () => true, ui: { notify(text) { message = text; } } });
  assert.match(message, /modelMap/);
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), config);
});

test('Pi sends the mapped ID and relay key to a local HTTP endpoint', async (t) => {
  const requests = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    requests.push({ model: JSON.parse(body).model, auth: req.headers.authorization });
    // End the test request without simulating an SSE completion.
    res.writeHead(400, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: { message: 'local test stop' } }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const { dir } = await fixture(t, `http://127.0.0.1:${server.address().port}/v1`);
  const cli = fileURLToPath(new URL('./node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js', import.meta.url));
  const plugin = fileURLToPath(new URL('./index.ts', import.meta.url));
  const env = { PI_CODING_AGENT_DIR: dir, HOME: dir, USERPROFILE: dir, PATH: process.env.PATH };
  if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot;
  try {
    const run = promisify(execFile)(process.execPath, [cli, '--offline', '--no-session', '--no-extensions', '-e', plugin,
      '--model', 'openai/gpt-4o', '-p', 'test'], { env, cwd: dir, timeout: 20000 });
    run.child.stdin.end();
    await run;
  } catch (err) {
    assert.match(`${err.stderr} ${err.stdout}`, /local test stop/);
  }
  assert.deepEqual(requests, [{ model: 'vendor/a', auth: 'Bearer test-a' }]);
});
