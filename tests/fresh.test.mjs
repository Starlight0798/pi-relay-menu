import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

test('fresh Relay-only setup: create a chat model, switch lines and use the saved route in Pi', async t => {
  const home = await mkdtemp(join(tmpdir(), 'relay-fresh-'));
  const dir = join(home, 'agent');
  const paths = { HOME: home, USERPROFILE: home, PI_CODING_AGENT_DIR: dir };
  const previous = { ...process.env };
  Object.assign(process.env, paths);
  t.after(async () => {
    for (const name of Object.keys(paths)) {
      if (previous[name] === undefined) delete process.env[name];
      else process.env[name] = previous[name];
    }
    await rm(home, { recursive: true, force: true });
  });

  const requests = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    requests.push({ url: req.url, auth: req.headers.authorization, model: JSON.parse(body).model });
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const choice = { index: 0, delta: { role: 'assistant', content: 'local reply' }, finish_reason: 'stop' };
    res.end(`data: ${JSON.stringify({ choices: [choice] })}\n\ndata: [DONE]\n\n`);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${server.address().port}`;
  const first = `${origin}/first/v1`, second = `${origin}/second/v1`;

  // Import after isolating both Pi's agent directory and the user's home.
  const { default: extension } = await import('../index.ts');
  const { modelText } = await import('../src/i18n/models.ts');
  const { profileText } = await import('../src/i18n/profiles.ts');
  const { ModelRuntime, ModelRegistry } = await import('@earendil-works/pi-coding-agent');
  const runtime = await ModelRuntime.create({ modelsPath: null, allowModelNetwork: false, refreshOnCreate: false });
  const modelRegistry = new ModelRegistry(runtime);
  let command, selections, inputs;
  const ctx = {
    isIdle: () => true, modelRegistry,
    ui: {
      select(title, options) {
        const pick = selections.shift();
        if (pick === undefined) return; // Exit the redisplayed menu.
        const answer = options.find(row => row.includes(pick));
        assert.ok(answer, `${title}: ${pick} not in ${options}`);
        return answer;
      },
      input() { return inputs.shift(); },
      confirm: () => true, setStatus() {},
      notify(message, level) { if (level === 'error') assert.fail(message); },
    },
  };
  await extension({
    on() {}, registerShortcut() {},
    registerCommand(name, options) { if (name === 'relay') command = options.handler; },
    registerProvider: modelRegistry.registerProvider.bind(modelRegistry),
    unregisterProvider: modelRegistry.unregisterProvider.bind(modelRegistry),
    setModel(model) { ctx.model = model; return true; },
  });
  async function relay(args, choices, answers = []) {
    selections = choices;
    inputs = answers;
    await command(args, ctx);
    assert.deepEqual(selections, []);
    assert.deepEqual(inputs, []);
  }

  const provider = 'fresh-chat';
  const noNativeModels = () => assert.rejects(access(join(dir, 'models.json')), { code: 'ENOENT' });
  try {
    await noNativeModels();
    assert.equal(modelRegistry.find(provider, 'chat'), undefined);
    await relay('add', [profileText.saveOnly], [provider, 'First', first, 'key-first', '']);
    await relay('models', [provider, modelText.add, modelText.chat], ['chat', 'openai-completions']);
    await relay('add', [profileText.saveOnly], [provider, 'Second', second, 'key-second', '']);
    await relay(provider, [first]);
    ctx.model = modelRegistry.find(provider, 'chat');
    assert.equal(ctx.model?.baseUrl, first);
    assert.equal(ctx.model.api, 'openai-completions');
    await relay('map', [second, 'chat'], ['vendor/chat']);
    await relay('', [second]);
    assert.equal(ctx.model.baseUrl, second);
    assert.equal(modelRegistry.getRegisteredProviderConfig(provider).apiKey, 'key-second');
  } finally {
    await runtime.dispose();
  }

  const config = JSON.parse(await readFile(join(dir, 'relay-profiles.json'), 'utf8'));
  assert.equal(config.version, 2);
  const group = config.providers[provider];
  assert.equal(group.relays.length, 2);
  assert.equal(group.current, group.relays[1].id);
  assert.equal(group.previous, group.relays[0].id);
  await noNativeModels();

  const cli = fileURLToPath(new URL('../node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js', import.meta.url));
  const plugin = process.env.RELAY_TEST_PACKED_ENTRY ?? fileURLToPath(new URL('../index.ts', import.meta.url));
  const env = { ...paths, PATH: process.env.PATH };
  if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot;
  async function restart() {
    const run = promisify(execFile)(process.execPath, [cli, '--offline', '--no-session', '--no-extensions', '-e', plugin,
      '--model', `${provider}/chat`, '-p', 'test'], { env, cwd: home, timeout: 20000 });
    run.child.stdin.end();
    const { stdout } = await run;
    assert.match(stdout, /local reply/);
    assert.deepEqual(requests.splice(0), [{ url: '/second/v1/chat/completions', auth: 'Bearer key-second', model: 'vendor/chat' }]);
    await noNativeModels();
  }
  await restart();
  // v0.5.0 stored chat-only catalogs without a mode. Startup must not rewrite the file.
  delete group.modelMode;
  const legacy = JSON.stringify({ ...config, version:1 });
  const path = join(dir, 'relay-profiles.json');
  await writeFile(path, legacy);
  await restart();
  assert.equal(await readFile(path, 'utf8'), legacy);
});
