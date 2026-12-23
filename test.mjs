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
      getRegisteredProviderConfig: () => registered,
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
  selections = [1]; // B is now pinned above A.
  await command('', ctx);
  assert.equal(send().model, 'vendor/a');
  selections = [0];
  await command('remove', ctx);
  assert.equal(registered, undefined);
  assert.equal(send(), payload);
});

test('advanced menu: inheritance, active edits, reset, isolation and invalid input', async (t) => {
  const { path, baseUrl } = await fixture(t);
  const original = { provider: 'openai', id: 'gpt-4o', baseUrl: 'https://original.example', api: 'openai-responses',
    compat: { supportsStore: true, chatTemplateKwargs: { keep: 1, change: 2 } }, contextWindow: 128000 };
  const image = { ...original, type: 'image', id: 'pic', api: 'image-api' };
  const classifier = { ...original, type: 'classifier', id: 'classify', api: 'classifier-api' };
  let command, registered, selections, text, error, confirmed = true;
  const pi = {
    on() {}, registerShortcut() {}, registerCommand(_, options) { command = options.handler; },
    registerProvider(_, patch) { registered = { ...registered, ...patch }; },
    unregisterProvider() { registered = undefined; },
    setModel(m) { ctx.model = m; return true; },
  };
  const ctx = {
    isIdle: () => true, model: { ...original, baseUrl },
    modelRegistry: {
      getRegisteredProviderConfig: () => registered,
      getModelsOfType(type) {
        const all = registered?.models ?? [original, { ...original, id: 'second' }, image, classifier];
        return all.filter(m => (m.type ?? 'chat') === type);
      },
      find: () => registered.models?.[0] ?? { ...original, baseUrl: registered.baseUrl },
    },
    ui: {
      select: (_, options) => options[selections.shift()], editor: () => text,
      confirm: () => confirmed, setStatus() {},
      notify(message, level) { if (level === 'error') error = message; },
    },
  };
  await extension(pi);
  const edit = async (site, field, value, invalid = false) => {
    selections = [site, field]; text = value; error = undefined;
    await command('advanced', ctx);
    if (invalid) assert.ok(error); else assert.equal(error, undefined);
  };
  const switchTo = async (site) => {
    selections = [registered.baseUrl === (site ? 'https://b.example/v1' : baseUrl) ? 0 : 1]; error = undefined;
    await command('', ctx);
    assert.equal(error, undefined);
  };
  await edit(1, 1, '{"X-Test":"test"}');
  await edit(1, 0, 'ua-b');
  await edit(1, 2, '{"supportsStore":false,"chatTemplateKwargs":{"change":3}}');
  assert.equal(registered.headers, undefined);
  assert.equal(registered.models, undefined);
  await switchTo(1);
  assert.deepEqual(registered.headers, { 'X-Test': 'test', 'User-Agent': 'ua-b' });
  assert.deepEqual(registered.models.map(m => m.id), ['gpt-4o', 'second', 'pic', 'classify']);
  assert.ok(registered.models.every(m => m.baseUrl === 'https://b.example/v1'));
  assert.deepEqual(ctx.model.compat, { supportsStore: false, chatTemplateKwargs: { keep: 1, change: 3 } });
  assert.equal(ctx.model.contextWindow, 128000);
  assert.deepEqual(registered.models[2].compat, original.compat);
  await edit(1, 2, '{"supportsStrictMode":true}');
  assert.deepEqual(ctx.model.compat, { ...original.compat, supportsStrictMode: true });
  const snapshot = await readFile(path, 'utf8');
  await edit(1, 0, undefined);
  await edit(1, 1, '{"X-Test":"bad\\nvalue"}', true);
  await edit(1, 1, '{"X-Test":"!command"}', true);
  await edit(1, 2, '{"supportsStore":"false"}', true);
  await edit(1, 2, '[]', true);
  await edit(1, 2, '{', true);
  confirmed = false;
  await edit(1, 0, 'discard');
  confirmed = true;
  assert.equal(await readFile(path, 'utf8'), snapshot);
  await switchTo(0);
  assert.equal(registered.headers, undefined);
  assert.equal(registered.models, undefined);
  assert.deepEqual(ctx.model.compat, { supportsStore: true, chatTemplateKwargs: { keep: 1, change: 2 } });
  await switchTo(1);
  await edit(1, 0, '');
  assert.deepEqual(registered.headers, { 'X-Test': 'test' });
  await edit(1, 1, '{}');
  await edit(1, 2, '{}');
  const saved = JSON.parse(await readFile(path, 'utf8')).providers.openai.relays[1];
  assert.equal(saved.headers, undefined);
  assert.equal(saved.compat, undefined);
  assert.equal(registered.models, undefined);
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

async function localRequest(t, configure) {
  const requests = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    requests.push({ body: JSON.parse(body), headers: req.headers, url: req.url });
    // End the test request without simulating an SSE completion.
    res.writeHead(400, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: { message: 'local test stop' } }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const files = await fixture(t, `http://127.0.0.1:${server.address().port}/v1`);
  const { dir } = files;
  const options = await configure?.(files);
  const cli = fileURLToPath(new URL('./node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js', import.meta.url));
  const plugin = options?.plugin ?? fileURLToPath(new URL('./index.ts', import.meta.url));
  const env = { PI_CODING_AGENT_DIR: dir, HOME: dir, USERPROFILE: dir, PATH: process.env.PATH };
  if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot;
  try {
    const run = promisify(execFile)(process.execPath, [cli, '--offline', '--no-session', '--no-extensions', '-e', plugin,
      '--model', options?.model ?? 'openai/gpt-4o', '-p', 'test'], { env, cwd: dir, timeout: 20000 });
    run.child.stdin.end();
    await run;
  } catch (err) {
    assert.match(`${err.stderr} ${err.stdout}`, /local test stop/);
  }
  assert.equal(requests.length, 1);
  return requests[0];
}

test('Pi sends the mapped ID and relay key to a local HTTP endpoint', async (t) => {
  const { body, headers } = await localRequest(t);
  assert.equal(body.model, 'vendor/a');
  assert.equal(headers.authorization, 'Bearer test-a');
});

test('Pi applies relay compat and headers before the first request without losing provider defaults', async (t) => {
  const { body, headers, url } = await localRequest(t, async ({ dir, path }) => {
    const config = JSON.parse(await readFile(path, 'utf8'));
    Object.assign(config.providers.openai.relays[0], {
      api: 'openai-completions', headers: { 'user-agent': 'relay-ua', 'X-Relay': 'site' },
      compat: { supportsStore: false, maxTokensField: 'max_tokens' },
    });
    await writeFile(path, JSON.stringify(config));
    await writeFile(join(dir, 'models.json'), JSON.stringify({ providers: { openai: {
      headers: { 'User-Agent': 'original-ua', 'X-Default': 'keep' },
      compat: { sendSessionAffinityHeaders: true, supportsStore: true, maxTokensField: 'max_completion_tokens' },
    } } }));
  });
  assert.equal(url, '/v1/chat/completions');
  assert.equal(headers['user-agent'], 'relay-ua');
  assert.equal(headers['x-relay'], 'site');
  assert.equal(headers['x-default'], 'keep');
  assert.ok(headers['x-session-affinity']);
  assert.equal(headers.authorization, 'Bearer test-a');
  assert.equal(body.model, 'vendor/a');
  assert.ok(body.max_tokens > 0);
  assert.equal(body.max_completion_tokens, undefined);
  assert.equal(body.store, undefined);
});

test('real Pi: switching back from a special relay restores the custom provider baseline', async (t) => {
  const { headers, body, url } = await localRequest(t, async ({ dir, path, baseUrl }) => {
    const provider = 'example-ds';
    const defaults = {
      api: 'openai-completions', baseUrl, apiKey: 'dummy', headers: { 'User-Agent': 'default-ua' },
      compat: { sendSessionAffinityHeaders: true, supportsStore: false, maxTokensField: 'max_tokens' },
      models: [{ id: 'flash', name: 'Flash', reasoning: true, contextWindow: 1000000, maxTokens: 384000 }],
    };
    const relays = [
      { id: 'special', name: 'Special', baseUrl, apiKey: 'special-key', headers: { 'User-Agent': 'special-ua', 'X-Special': 'true' },
        compat: { maxTokensField: 'max_completion_tokens', sendSessionAffinityHeaders: false } },
      { id: 'normal', name: 'Normal', baseUrl, apiKey: 'normal-key' },
    ];
    await writeFile(join(dir, 'models.json'), JSON.stringify({ providers: { [provider]: defaults } }));
    await writeFile(path, JSON.stringify({ version: 1, providers: { [provider]: { current: 'special', relays } } }));
    // Exercise the real runtime and registry; replace only the UI selection in print mode.
    const plugin = join(dir, 'simulate.ts');
    await writeFile(plugin, `
      import relay from ${JSON.stringify(fileURLToPath(new URL('./index.ts', import.meta.url)))};
      export default async function(pi) {
        let command;
        await relay({ ...pi, registerCommand(name, options) { command = options.handler; } });
        pi.on('session_start', async (_, ctx) => {
          if (ctx.model.compat.maxTokensField !== 'max_completion_tokens' || ctx.model.compat.sendSessionAffinityHeaders !== false) return;
          await command('', { ...ctx, isIdle: () => true, ui: { ...ctx.ui, confirm: () => true, select: (_, choices) => choices[1] } });
        });
      }
    `);
    return { plugin, model: provider + '/flash' };
  });
  assert.equal(url, '/v1/chat/completions');
  assert.equal(body.model, 'flash');
  assert.ok(body.max_tokens > 0);
  assert.equal(body.max_completion_tokens, undefined);
  assert.equal(headers['user-agent'], 'default-ua');
  assert.equal(headers['x-special'], undefined);
  assert.equal(headers.authorization, 'Bearer normal-key');
  assert.ok(headers['x-session-affinity']);
});

test('real Pi: custom catalog at startup, alias and layered overrides without models.json', async t => {
  const { headers, body, url } = await localRequest(t, async ({ path, baseUrl }) => {
    const group = {
      defaults: {
        api: 'openai-completions', headers: { 'User-Agent': 'parent', 'X-Common': 'shared' },
        compat: { sendSessionAffinityHeaders: true, maxTokensField: 'max_completion_tokens' },
      },
      models: [{ id: 'flash', reasoning: true, thinkingLevelMap: { low: 'low', medium: null },
        contextWindow: 1000000, maxTokens: 384000, compat: { supportsStore: false } }],
      current: 'a', relays: [{ id: 'a', name: 'A', apiKey: 'example-key', baseUrl,
        headers: { 'user-agent': 'child' }, compat: { maxTokensField: 'max_tokens' }, modelMap: { flash: 'vendor/flash' } }],
    };
    await writeFile(path, JSON.stringify({ version: 1, providers: { 'sample-chat': group } }));
    return { model: 'sample-chat/flash' };
  });
  assert.equal(url, '/v1/chat/completions');
  assert.equal(headers['user-agent'], 'child');
  assert.equal(headers['x-common'], 'shared');
  assert.equal(headers.authorization, 'Bearer example-key');
  assert.ok(headers['x-session-affinity']);
  assert.equal(body.model, 'vendor/flash');
  assert.ok(body.max_tokens > 0);
  assert.equal(body.max_completion_tokens, undefined);
  assert.equal(body.store, undefined);
});

test('real Pi: defaults layer retains the built-in catalog and applies before the first request', async t => {
  const { headers, body, url } = await localRequest(t, async ({ path }) => {
    const config = JSON.parse(await readFile(path, 'utf8'));
    config.providers.openai.defaults = { api: 'openai-completions', headers: { 'User-Agent': 'group-ua' },
      compat: { maxTokensField: 'max_tokens', sendSessionAffinityHeaders: true } };
    await writeFile(path, JSON.stringify(config));
  });
  assert.equal(url, '/v1/chat/completions');
  assert.equal(headers['user-agent'], 'group-ua');
  assert.ok(headers['x-session-affinity']);
  assert.equal(body.model, 'vendor/a');
  assert.ok(body.max_tokens > 0);
});
