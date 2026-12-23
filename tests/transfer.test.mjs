import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { planImport, restoreConfig, subset, writeExport } from '../src/core/transfer.ts';
import { transfer, backups } from '../src/ui/transfer.ts';
import { listBackups } from '../src/core/storage.ts';

const empty = { version: 1, providers: {} };
const relay = { id: 'one', name: '主线路', baseUrl: 'https://a.example/private-path', apiKey: 'private-key',
  headers: { Authorization: 'private-header' }, note: 'private-note', favorite: true, lastUsed: 123,
  compat: { chatTemplateArgs: { token: 'private-arg' } }, modelMap: { a: 'private-model' } };
const config = { version: 1, settings: { sort: 'name' }, providers: { openai: { current: 'one', relays: [relay] } } };

async function temporary(t) {
  const dir = await mkdtemp(join(tmpdir(), 'pi-transfer-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function context(choices, answers, input = '') {
  const messages = [], calls = [];
  return {
    messages, calls,
    commit: async (...args) => calls.push(args),
    ui: {
      select: async (_, options) => options[choices.shift()],
      confirm: async (title, body) => { messages.push(`${title} ${body}`); return answers.shift(); },
      notify: message => messages.push(message),
      editor: async () => input,
      input: async () => input,
    },
  };
}

test('完整导出保留设置和元数据，独占写入，脱敏只保留名称和来源', async t => {
  const dir = await temporary(t);
  const full = join(dir, 'full.json'), masked = join(dir, 'masked.json');
  await writeExport(full, config, false);
  if (process.platform !== 'win32') assert.equal((await stat(full)).mode & 0o777, 0o600);
  await assert.rejects(writeExport(full, empty, false), { code: 'EEXIST' });
  assert.deepEqual(JSON.parse(await readFile(full, 'utf8')), config);
  await writeExport(masked, config, true);
  const text = await readFile(masked, 'utf8');
  assert.doesNotMatch(text, /private-|apiKey|headers/);
  assert.equal(JSON.parse(text).providers.openai.relays[0].baseUrl, 'https://a.example');
  await assert.rejects(planImport(empty, text, assert.fail), /脱敏/);
});

test('子集不携带未选线路、悬空选择或全局设置，取消明文警告不写文件', async t => {
  const other = { id: 'two', name: '备用', baseUrl: 'https://b.example', apiKey: 'b' };
  const both = { ...config, providers: { openai: { current: 'one', relays: [relay, other] } } };
  const expected = { version: 1, providers: { openai: { relays: [other] } } };
  assert.deepEqual(subset(both, new Set([other])), expected);
  const ctx = context([3, 1, 2, 0, 2], [true, false], 'out.json');
  ctx.cwd = await temporary(t);
  await transfer(ctx, both, assert.fail);
  assert.deepEqual(JSON.parse(await readFile(join(ctx.cwd, 'out.json'), 'utf8')), expected);
  ctx.ui.input = async () => 'cancel.json';
  await transfer(ctx, both, assert.fail);
  assert.match(ctx.messages.at(-1), /明文/);
  await assert.rejects(stat(join(ctx.cwd, 'cancel.json')), { code: 'ENOENT' });
});

test('同名或同 ID 可逐条另存为独立线路，不重定向已有选择',async()=>{
  const text=JSON.stringify({...config,providers:{openai:{relays:[{...relay,apiKey:'another'}]}}});
  const ctx=context([1,1],[true],'另存');
  ctx.ui.editor=async()=>text;
  await transfer(ctx,config,ctx.commit);
  const g=ctx.calls[0][0].providers.openai;
  assert.equal(g.current,relay.id);
  assert.equal(g.relays[0].apiKey,relay.apiKey);
  assert.notEqual(g.relays[1].id,relay.id);
  assert.equal(g.relays[1].name,'另存');
  assert.equal(g.relays[1].apiKey,'another');
});
test('重复片段、尾逗号及含引号和括号的字符串均保留；同站不同密钥可并存', async () => {
  const first = { baseUrl: 'https://x.example', apiKey: 'a,}"{', api: 'openai-responses',
    headers: { 'X-Test': 'value,]' }, compat: { chatTemplateArgs: { nested: [1, 2] } } };
  const text = `"openai": ${JSON.stringify(first)},\n"openai": {"baseUrl":"https://x.example","apiKey":"b",},\n"openai": ${JSON.stringify(first)},`;
  const { next, counts } = await planImport(empty, text, assert.fail);
  assert.deepEqual(counts, { added: 2, duplicates: 1, conflicts: 0, skipped: 0 });
  const [a, b] = next.providers.openai.relays;
  assert.deepEqual(a, { ...first, id: a.id, name: a.name });
  assert.notEqual(a.id, b.id);
  assert.equal(next.providers.openai.current, undefined);
  assert.deepEqual(empty.providers, {});
});

test('本地格式合并不覆盖冲突、当前选择或用户设置', async () => {
  const extra = { ...relay, id: 'new', name: '新线路', apiKey: 'new-key' };
  const source = { version: 1, providers: { openai: { current: 'new', relays: [extra, { ...relay, apiKey: 'changed' }, { ...relay, id: 'dup' }] } } };
  const { next, counts } = await planImport(config, JSON.stringify(source), assert.fail);
  assert.deepEqual(counts, { added: 1, duplicates: 1, conflicts: 1, skipped: 0 });
  assert.deepEqual(next.providers.openai, { current: 'one', relays: [relay, extra] });
  assert.deepEqual(next.settings, config.settings);
  assert.equal(config.providers.openai.relays.length, 1);
});

test('拒绝动态凭据、无效地址、歧义字段和非法配置，错误不回显密钥', async () => {
  const blocks = [' !echo private-key', '$SECRET', '${TOKEN}', 'OPENAI_API_KEY'].map(apiKey => ({ apiKey }));
  blocks.push({ apiKey: 'private-key', headers: { Authorization: 'Bearer $SECRET' } },
    { apiKey: 'private-key', headers: { X: '!echo private-key' } }, { apiKey: 'private-key', baseUrl: 'file:///tmp' });
  const result = await planImport(empty, JSON.stringify({ providers: Object.fromEntries(blocks.map((b, i) => [`p${i}`, b])) }), assert.fail);
  assert.equal(result.counts.skipped, blocks.length);
  assert.deepEqual(result.next, empty);
  for (const text of ['"p":{"apiKey":"private-key","baseUrl":"a","baseUrl":"b"}',
    '{"version":2,"providers":{}}', '"p":{"apiKey":"private-key" BAD}', '{"providers":{"__proto__":{}}}']) {
    await assert.rejects(planImport(empty, text, assert.fail), e => !e.message.includes('private-key'));
  }
  const dynamic = { version: 1, providers: { openai: { relays: [{ ...relay, apiKey: '$SECRET' }] } } };
  assert.throws(() => restoreConfig(dynamic));
  await assert.rejects(planImport(empty, JSON.stringify(dynamic), assert.fail), /导入失败/);
});

test('Pi 文件缺失 URL：仅经确认使用唯一聊天模型地址，再确认预览；不展示密钥', async t => {
  const dir = await temporary(t);
  await writeFile(join(dir, 'models.json'), JSON.stringify({ providers: { openai: { apiKey: 'private-key', models: [{ id: 'custom' }] } } }));
  for (const [answers, expected] of [[[false], 0], [[true, false], 0], [[true, true], 1]]) {
    const ctx = context([0], answers, 'models.json');
    ctx.cwd = dir;
    const lookups = [];
    ctx.modelRegistry = { getModelsOfType: (...args) => { lookups.push(args); return [{ baseUrl: 'https://override.example/v1' }]; } };
    await transfer(ctx, config, ctx.commit);
    assert.deepEqual(lookups, [['chat', 'openai']]);
    assert.match(ctx.messages[0], /override\.example/);
    assert.match(ctx.messages[1], /自定义模型/);
    assert.equal(ctx.messages.some(message => message.includes('已导入')), expected === 1);
    assert.doesNotMatch(ctx.messages.join(''), /private-key/);
    assert.equal(ctx.calls.length, expected);
    if (expected) {
      const [[next, reason]] = ctx.calls;
      assert.equal(reason, 'import');
      assert.equal(next.providers.openai.current, 'one');
      assert.equal(next.providers.openai.relays[1].baseUrl, 'https://override.example/v1');
      assert.equal(next.providers.openai.relays[1].models, undefined);
    }
  }
});

test('模型地址不唯一或不安全时不猜测，不提交', async () => {
  for (const urls of [[], ['https://a.example', 'https://b.example'], ['https://user:private-key@x.example'], ['http://x.example']]) {
    const ctx = context([1], [true, true], '"openai":{"apiKey":"private-key"}');
    ctx.modelRegistry = { getModelsOfType: () => urls.map(baseUrl => ({ baseUrl })) };
    await transfer(ctx, config, ctx.commit);
    assert.equal(ctx.calls.length, 0);
    assert.match(ctx.messages.join(''), /跳过/);
    assert.doesNotMatch(ctx.messages.join(''), /private-key/);
  }
});

test('粘贴混合片段只导入有效项，预览提示冲突和跳过数，语法错误不回显原文', async () => {
  const text = `"openai":{"name":"主线路","baseUrl":"https://b.example","apiKey":"private-key"},
    "openai":{"baseUrl":"https://c.example","apiKey":"$SECRET"},
    "openai":{"baseUrl":"https://d.example","apiKey":"private-key"},`;
  const ctx = context([1, 0, 1], [true], text); // 粘贴 → 跳过冲突 → 再次粘贴
  await transfer(ctx, config, ctx.commit);
  assert.match(ctx.messages[0], /新增 1 .*冲突 1 .*未授权 1/);
  assert.equal(ctx.calls[0][0].providers.openai.relays[1].baseUrl, 'https://d.example');
  ctx.ui.editor = async () => '"openai": {"apiKey":private-key}';
  await transfer(ctx, config, ctx.commit);
  assert.equal(ctx.calls.length, 1);
  assert.match(ctx.messages.at(-1), /导入失败/);
  assert.doesNotMatch(ctx.messages.join(''), /private-key|SECRET/);
});

test('独立目录手动备份、取消恢复及确认恢复', async t => {
  const original = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = await temporary(t);
  t.after(() => {
    if (original === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = original;
  });
  const ctx = context([0, 0, 1, 1], [false, true, false, true]);
  await backups(ctx, config, ctx.commit);
  assert.deepEqual(await listBackups(), []);
  await backups(ctx, config, ctx.commit);
  assert.equal((await listBackups()).length, 1);
  await backups(ctx, empty, ctx.commit);
  assert.deepEqual(ctx.calls, []);
  await backups(ctx, empty, ctx.commit);
  assert.deepEqual(ctx.calls, [[config, 'restore']]);
  assert.match(ctx.messages.at(-2), /当前选择/);
  assert.match(ctx.messages.at(-1), /已恢复备份/);
  assert.doesNotMatch(ctx.messages.join(''), /private-key/);
});
