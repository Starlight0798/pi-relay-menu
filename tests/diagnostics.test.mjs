import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { diagnostics, latencyLabels } from "../src/diagnostics/index.ts";
import { discoverModels } from "../src/diagnostics/probes.ts";
import { remoteModels } from "../src/ui/remote.ts";
import { diagnose } from "../src/ui/manage.ts";
import { nativeText } from "../src/i18n/native.ts";

const key = "dummy-private-key";
const secret = "dummy-header-value";
const session = "private-session-text";

async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), "relay-diagnostics-"));
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = dir;
  t.after(async () => {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    await rm(dir, { recursive: true, force: true });
  });
  const requests = [], ui = [];
  const fixture = { dir, requests, ui, connections: 0, reply: res => res.end('{"data":[]}') };
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    requests.push({ method: req.method, path: req.url, headers: req.headers, body });
    fixture.reply(res);
  });
  server.on("connection", () => fixture.connections++);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  const relay = {
    id: "a", name: "A", baseUrl: `http://127.0.0.1:${server.address().port}/private-path/v1`,
    apiKey: key, headers: { "X-Extra": secret }, modelMap: { local: "remote" },
  };
  const config = { version: 1, providers: { p: { relays: [relay] } }, settings: { timeoutMs: 1500 } };
  const model = { provider: "p", id: "local", api: "openai-responses" };
  function context(choices, confirms = []) {
    return {
      model, modelRegistry: { getModelsOfType: () => [model] },
      sessionManager: { getEntries: () => [session] },
      ui: {
        select: async (title, options) => {
          ui.push([title, options]);
          const match = choices.shift();
          if (!match) return;
          const option = options.find(s => s.includes(match));
          assert.ok(option, `${match}: ${options}`);
          return option;
        },
        confirm: async (title, body) => {
          ui.push([title, body]);
          assert.ok(confirms.length, `unexpected confirmation: ${title}`);
          return confirms.shift();
        },
        notify: message => ui.push(message),
      },
    };
  }
  return Object.assign(fixture, { relay, config, context, cache: join(dir, "relay-diagnostics.json") });
}

test("read-only labels, cancellation, key and independent cost consent never initiate a connection", async t => {
  const f = await setup(t);
  assert.deepEqual([...(await latencyLabels(f.config))], [["p:a", "未测试"]]);
  await diagnostics(f.context([]), f.config);
  await diagnostics(f.context(["鉴权"], [false]), f.config);
  await diagnostics(f.context(["最小模型"], [true, false]), f.config);
  assert.equal(f.connections, 0);
  assert.match(JSON.stringify(f.ui), /HTTP 明文/);
  assert.match(JSON.stringify(f.ui), /确认可能产生费用/);
  assert.deepEqual(await readdir(f.dir), []);
});

test("network opens TCP without HTTP or keys; private cache expires and invalidates changed settings", async t => {
  const f = await setup(t);
  await diagnostics(f.context(["网络"]), f.config, "p", "a");
  assert.equal(f.connections, 1);
  assert.equal(f.requests.length, 0);
  assert.match((await latencyLabels(f.config)).get("p:a"), /网络 \d+ms/);
  if (process.platform !== "win32") assert.equal((await stat(f.cache)).mode & 0o777, 0o600);
  const raw = await readFile(f.cache, "utf8");
  for (const part of [key, secret, "private-path", "127.0.0.1"]) assert.ok(!raw.includes(part));
  for (const patch of [{ apiKey: "new" }, { headers: {} }, { disabled: true }, { baseUrl: "http://127.0.0.1" }, { api: "other" }, { modelMap: {} }]) {
    const copy = structuredClone(f.config);
    Object.assign(copy.providers.p.relays[0], patch);
    assert.deepEqual([...(await latencyLabels(copy))], patch.disabled ? [] : [["p:a", "未测试"]]);
  }
  const data = JSON.parse(raw);
  Object.values(data)[0].at -= 3600000;
  await writeFile(f.cache, JSON.stringify(data));
  assert.equal((await latencyLabels(f.config)).get("p:a"), "未测试");
  await writeFile(f.cache, "{");
  let warnings = 0;
  assert.equal((await latencyLabels(f.config, () => warnings++)).get("p:a"), "未测试");
  assert.equal(warnings, 1);
  assert.equal(f.connections, 1);
});

test("protocol-specific model lists and independent, mapped minimal requests", async t => {
  const f = await setup(t);
  for (const [api, path, field, header] of [
    [undefined, "responses", "output", "authorization"],
    ["openai-completions", "chat/completions", "choices", "authorization"],
    ["anthropic-messages", "messages", "content", "x-api-key"],
    ["google-generative-ai", "models/remote:generateContent", "candidates", "x-goog-api-key"],
  ]) {
    f.relay.api = api;
    const google = header === "x-goog-api-key";
    f.reply = res => res.end(google ? '{"models":[]}' : '{"data":[]}');
    await diagnostics(f.context(["鉴权"], [true]), f.config);
    assert.match((await latencyLabels(f.config)).get("p:a"), /列表 \d+ms/);
    const list = f.requests.at(-1);
    assert.equal(list.path, "/private-path/v1/models");
    assert.equal(list.method, "GET");
    assert.equal(list.body, "");
    f.reply = res => res.end(JSON.stringify({ [field]: [{}] }));
    await diagnostics(f.context(["最小模型"], [true, true]), f.config);
    assert.match((await latencyLabels(f.config)).get("p:a"), /请求 \d+ms/);
    const req = f.requests.at(-1);
    for (const r of [list, req]) {
      assert.equal(r.headers[header], header === "authorization" ? `Bearer ${key}` : key);
      assert.equal(r.headers["x-extra"], secret);
      if (header === "x-api-key") assert.equal(r.headers["anthropic-version"], "2023-06-01");
      assert.ok(!JSON.stringify(r).includes(session));
    }
    assert.equal(req.method, "POST");
    assert.equal(req.path, `/private-path/v1/${path}`);
    const body = JSON.parse(req.body);
    if (!google) assert.equal(body.model, "remote");
    if (!api) assert.deepEqual(body, { model: "remote", input: "Hi", max_output_tokens: 16, store: false });
    else if (google) assert.equal(body.generationConfig.maxOutputTokens, 1);
    else assert.deepEqual(body.messages, [{ role: "user", content: "Hi" }]);
  }
  assert.equal(f.requests.length, 8);
  assert.doesNotMatch(JSON.stringify(f.ui), /dummy-private|dummy-header|private-path|private-session/);
});

test("batch selected scope excludes disabled and unrelated targets, no implicit fallback", async t => {
  const f = await setup(t);
  for (const id of ["b", "c", "d"]) f.config.providers.p.relays.push({ ...f.relay, id, name: id, disabled: id === "d" });
  f.config.providers.other = { relays: [f.relay] };
  await diagnostics(f.context([]), f.config, "p", "missing");
  await diagnostics(f.context([]), f.config, "p", "d");
  await diagnostics(f.context(["鉴权", "批量选择", "1.", "3.", "完成"], [true]), f.config, "p");
  const labels = await latencyLabels(f.config);
  assert.deepEqual([...labels.keys()], ["p:a", "p:b", "p:c", "other:a"]);
  for (const key of ["p:a", "p:c"]) assert.match(labels.get(key), /^模型列表 \d+ms$/);
  for (const key of ["p:b", "other:a"]) assert.equal(labels.get(key), "未测试");
  assert.equal(f.requests.length, 2);
  await diagnostics(f.context(["鉴权", "全部"], [true]), f.config, "p");
  assert.equal(f.requests.length, 5);
  const subset = { ...f.config, providers: { other: f.config.providers.other } };
  await diagnostics(f.context(["网络"]), subset);
  assert.deepEqual([...(await latencyLabels(f.config)).keys()], ["p:a", "p:b", "p:c", "other:a"]);
});

test("unsupported is not a failed key; no redirect, server content or secrets in diagnostics", async t => {
  const f = await setup(t);
  const label = async () => (await latencyLabels(f.config)).get("p:a");
  f.relay.api = "google-vertex";
  await diagnostics(f.context(["鉴权"]), f.config);
  assert.match(await label(), /不支持此协议/);
  f.relay.api = "openai-responses";
  f.relay.headers.Host = "127.0.0.1";
  await diagnostics(f.context(["鉴权"]), f.config);
  assert.match(await label(), /不支持/);
  delete f.relay.headers.Host;
  assert.equal(f.connections, 0);
  for (const [code, pattern] of [[302, /重定向/], [401, /权限/], [404, /不支持或路径错误/], [429, /限流/], [500, /服务端/], [200, /格式异常/]]) {
    f.reply = res => res.writeHead(code, { Location: "/redirect-target" }).end(`echo: ${key} ${secret}`);
    await diagnostics(f.context(["鉴权"], [true]), f.config);
    assert.match(await label(), pattern);
  }
  assert.equal(f.requests.length, 6);
  assert.doesNotMatch(JSON.stringify(f.ui) + await readFile(f.cache, "utf8"), /dummy-private|dummy-header|private-path|echo:/);
});

test("HTTPS network probe reports TLS failure on a plain loopback server without an HTTP request", async t => {
  const f = await setup(t);
  f.relay.baseUrl = f.relay.baseUrl.replace("http:", "https:");
  await diagnostics(f.context(["网络"]), f.config);
  assert.match((await latencyLabels(f.config)).get("p:a"), /TLS/);
  assert.match(f.ui.at(-1), /TCP \d+ms/);
  assert.equal(f.requests.length, 0);
});

test("remote discovery is explicit, protocol-aware, bounded and rejects untrusted IDs", async t => {
  const f = await setup(t);
  f.relay.api = "openai-responses";
  f.reply = res => res.end(JSON.stringify({ data: [
    { id: "models/gpt-4o" }, { id: "gpt-4o" }, { id: "vendor/model.v2" },
  ] }));
  const found = await discoverModels(f.relay, 1000);
  assert.equal(found.outcome, "ok");
  assert.deepEqual(found.models.map(model => model.id), ["models/gpt-4o", "gpt-4o", "vendor/model.v2"]);
  assert.equal(f.requests.length, 1);
  assert.equal(f.requests[0].method, "GET");
  assert.equal(f.requests[0].path, "/private-path/v1/models");

  f.reply = res => res.end(JSON.stringify({ data: [{ id: "safe" }, { id: "bad id" }] }));
  const invalid = await discoverModels(f.relay, 1000);
  assert.equal(invalid.outcome, "invalid");
  assert.deepEqual(invalid.models, []);

  f.reply = res => res.writeHead(302, { Location: "/models" }).end();
  const redirect = await discoverModels(f.relay, 1000);
  assert.equal(redirect.outcome, "redirect");
  assert.equal(f.requests.length, 3);
});

test('remote ID actions are independent, opt-in, and never remap a direct test', async t => {
  const f = await setup(t);
  f.relay.api = 'openai-responses';
  f.reply = res => res.end(JSON.stringify({data:[{id:'new'},{id:'local'}]}));
  const {config,relay} = f;
  config.providers.p.models = [{id:'local',api:'openai-completions',contextWindow:8192}];
  const original = structuredClone(config), commits = [];
  const run = (choices, confirms) => remoteModels({config,ctx:f.context(choices,confirms),commit:next=>commits.push(next)}, {provider:'p',relay});
  await run([], [false]);
  await run([], [true,false]);
  assert.equal(f.connections,0);
  await run(['local','测试'], [true,true,true,false]);
  assert.deepEqual(f.requests.map(r=>r.method),['GET']);
  await run(['local','测试'], [true,true,true,true]);
  assert.equal(JSON.parse(f.requests.at(-1).body).model,'local');
  assert.match(f.requests.at(-1).path,/responses$/);
  assert.deepEqual(await readdir(f.dir),[]);
  await run(['new','映射','local'], [true,true,false]);
  await run(['new','添加'], [true,true,false]);
  assert.equal(commits.length,0);
  await run(['new','映射','local'], [true,true,true]);
  const mapped = structuredClone(original);
  mapped.providers.p.relays[0].modelMap.local = 'new';
  assert.deepEqual(commits[0],mapped);
  await run(['new','添加'], [true,true,true]);
  assert.equal(commits[1].version,2);
  assert.equal(commits[1].providers.p.modelMode,'replace');
  assert.deepEqual(commits[1].providers.p.models,[...original.providers.p.models,{id:'new',api:relay.api}]);
  assert.deepEqual(config,original);
  assert.doesNotMatch(JSON.stringify(f.ui),/dummy-private-key|dummy-header-value/);
});

test('a failed test opens the exact relay for inspection without another request or a save',async t=>{
  const f = await setup(t);
  f.reply = res => res.writeHead(403).end('not for display');
  const ctx = f.context(['鉴权',nativeText.inspect], [true]);
  await diagnose({ctx,config:f.config,commit:assert.fail},'p','a');
  assert.equal(f.requests.length,1);
  assert.match(JSON.stringify(f.ui),/403.*下一步/);
  assert.match(f.ui.at(-1)[0],/p.*A/);
  assert.doesNotMatch(JSON.stringify(f.ui),/not for display|dummy-private-key|dummy-header-value/);
});

test("total timeout includes a stalled response body", async t => {
  const f = await setup(t);
  f.config.settings.timeoutMs = 100;
  f.reply = res => res.write("{");
  await diagnostics(f.context(["鉴权"], [true]), f.config);
  assert.match((await latencyLabels(f.config)).get("p:a"), /超时/);
});
