import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

// Stub the diagnostics boundary only; no Pi session, disk config or network.
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '../diagnostics/index.ts' && context.parentURL?.endsWith('/ui/sites.ts')) {
      return { shortCircuit: true, url: 'data:text/javascript,export async function diagnostics(ctx,config){ctx.inspect(config)}' };
    }
    return next(specifier, context);
  },
});
const { sites } = await import('../src/ui/sites.ts');
hook.deregister();

const site = /^https:\/\/one\.example /;
const done = /^确认选择/;
const relay = (id, baseUrl, apiKey, extra) => ({ id, name: '同名', baseUrl, apiKey, ...extra });
function fixture() {
  return {
    version: 1,
    settings: { timeoutMs: 2345 },
    providers: {
      alpha: { current: 'outside', relays: [
        relay('a', 'https://ONE.example:443/v1/', 'secret-first', { note: '原备注' }),
        relay('b', 'https://one.example/v2%2Fbeta', 'secret-second', { favorite: true }),
        relay('off', 'https://one.example/off', 'secret-off', { disabled: true }),
        relay('outside', 'https://one.example:8080/v1', 'secret-outside'),
      ] },
      beta: { current: 'a', relays: [relay('a', 'https://one.example/messages', 'secret-third')] },
      gamma: { current: 'a', relays: [relay('a', 'http://one.example/v1', 'secret-other')] },
    },
  };
}

async function run(steps, config = fixture()) {
  const before = structuredClone(config);
  const active = new Map();
  if (before.providers.alpha) active.set('alpha', structuredClone(before.providers.alpha.relays[0]));
  const originalActive = structuredClone(active);
  const dialogs = [], commits = [], inspections = [];
  function answer() {
    assert.ok(steps.length, 'unexpected prompt');
    return steps.shift();
  }
  const ui = {
    async select(title, options) {
      dialogs.push({ title, options });
      const pick = answer();
      if (pick === undefined) return;
      const matches = options.filter(row => typeof pick === 'string' ? row === pick : pick.test(row));
      assert.equal(matches.length, 1, `expected one match for ${pick}`);
      return matches[0];
    },
    async input(title, placeholder) { dialogs.push({ title, placeholder }); return answer(); },
    async confirm(title, message) { dialogs.push({ title, message }); return answer(); },
    notify(title, severity) { dialogs.push({ title, severity }); },
  };
  await sites({ ui, inspect: next => inspections.push(next) }, config, active, async (next, reason) => {
    assert.equal(next, config);
    commits.push(reason);
  });
  assert.deepEqual(steps, []);
  assert.deepEqual(active, originalActive);
  assert.doesNotMatch(JSON.stringify([dialogs, commits]), /secret-|new-key/);
  if (!commits.length) assert.deepEqual(config, before);
  else {
    assert.equal(commits.length, 1);
    assert.ok(commits[0]);
    assert.deepEqual(config.providers.gamma, before.providers.gamma);
  }
  return { config, dialogs, commits, inspections };
}

test('group by canonical origin, distinguish saved selection from session and show paths', async () => {
  const { dialogs, commits } = await run([site, undefined]);
  assert.equal(dialogs[0].options.length, 3);
  assert.match(dialogs[1].title, /alpha \/v1\/ .*会话生效.*原备注/);
  assert.match(dialogs[1].title, /beta \/messages .*已选/);
  assert.doesNotMatch(dialogs[1].title, /outside|gamma/);
  assert.deepEqual(commits, []);
  const empty = await run([], { version: 1, providers: {} });
  assert.equal(empty.dialogs[0].severity, 'warning');
});

test('switch selected providers once, choose one enabled variant and timestamp only the targets', async () => {
  const start = Date.now();
  const { config, dialogs, commits } = await run([site, '批量切换', '全选', done, /v2%2Fbeta/, true]);
  assert.equal(dialogs.findLast(dialog => dialog.options).options.length, 2);
  const { alpha, beta } = config.providers;
  const used = alpha.relays[1].lastUsed;
  assert.ok(used >= start && used <= Date.now());
  const expected = fixture();
  expected.providers.alpha.current = 'b';
  expected.providers.alpha.previous = 'a'; // This session is on a, not the disk selection.
  expected.providers.alpha.relays[1].lastUsed = used;
  expected.providers.beta.relays[0].lastUsed = used;
  assert.equal(beta.current, 'a');
  assert.deepEqual(config, expected);
  assert.equal(commits.length, 1);
});

test('toggle a subset and abort variant selection or final confirmation atomically', async () => {
  const { config } = await run([site, '批量切换', '全选', /alpha/, done, true]);
  assert.deepEqual(config.providers.alpha, fixture().providers.alpha);
  assert.ok(config.providers.beta.relays[0].lastUsed);
  for (const tail of [[undefined], [/v1/, false], [/v1/, undefined]]) {
    const { commits } = await run([site, '批量切换', '全选', done, ...tail]);
    assert.deepEqual(commits, []);
  }
});

test('rotate only explicitly selected keys without revealing any key', async () => {
  const { config, dialogs, commits } = await run([site, '批量更新 API Key', /alpha \/v1/, /beta \/messages/, done, 'new-key', true]);
  const expected = fixture();
  expected.providers.alpha.relays[0].apiKey = 'new-key';
  expected.providers.beta.relays[0].apiKey = 'new-key';
  assert.deepEqual(config, expected);
  assert.match(dialogs.findLast(dialog => dialog.message).message, /原密钥可能不同/);
  assert.match(dialogs.findLast(dialog => dialog.message).message, /当前会话/);
  assert.deepEqual(commits, ['edit']);
  for (const key of ['  !cmd', '$ENV', 'x\ny', '', undefined]) {
    const result = await run([site, '批量更新 API Key', '全选', done, key]);
    assert.deepEqual(result.commits, []);
  }
});

test('changing origin requires explicit destination trust and retains paths and distinct keys', async () => {
  const change = [site, '修改站点地址', '全选', done];
  const target = 'https://NEW.example:8443/';
  const cancelled = await run([...change, target, false]);
  assert.deepEqual(cancelled.commits, []);
  assert.match(cancelled.dialogs.findLast(dialog => dialog.message).message, /API Key.*https:\/\/new.example:8443/);
  const { config } = await run([...change, target, true]);
  const expected = fixture();
  for (const line of [...expected.providers.alpha.relays.slice(0, 3), ...expected.providers.beta.relays]) {
    line.baseUrl = 'https://new.example:8443' + new URL(line.baseUrl).pathname;
  }
  assert.deepEqual(config, expected);
  for (const value of ['https://u:p@host', 'ftp://host', 'https://host/path', 'https://host?q', 'https://host#x', 'bad']) {
    const result = await run([...change, value]);
    assert.equal(result.dialogs.at(-1).severity, 'error');
    assert.deepEqual(result.commits, []);
  }
});

test('note and favorite changes respect the selected lines', async () => {
  const { config } = await run([site, '编辑备注', /alpha \/v1/, done, '新备注', true]);
  assert.equal(config.providers.alpha.relays[0].note, '新备注');
  await run([site, '编辑备注', /alpha \/v1/, done, '', true], config);
  await run([site, '添加收藏', /alpha \/v1/, done, true], config);
  assert.equal(config.providers.alpha.relays[0].favorite, true);
  await run([site, '取消收藏', /alpha \/v1/, done, true], config);
  const expected = fixture();
  delete expected.providers.alpha.relays[0].note;
  expected.providers.alpha.relays[0].favorite = false;
  assert.deepEqual(config, expected);
});

test('disable and delete warn about active overrides and clear only affected selections', async () => {
  for (const action of ['停用', '删除']) {
    const steps = [site, action, '全选', done];
    const cancelled = await run([...steps, false]);
    assert.deepEqual(cancelled.commits, []);
    const { config, dialogs, commits } = await run([...steps, true]);
    assert.match(dialogs.findLast(dialog => dialog.message).message, /恢复 Provider 原有配置/);
    assert.match(dialogs.findLast(dialog => dialog.message).message, /清除对应的已保存选择/);
    const { alpha, beta } = config.providers;
    assert.equal(alpha.current, 'outside');
    assert.deepEqual(alpha.relays.at(-1), fixture().providers.alpha.relays.at(-1));
    if (action === '删除') {
      assert.deepEqual(commits, ['delete']);
      assert.equal(alpha.relays.length, 1);
      assert.equal(beta, undefined);
    } else {
      assert.equal(beta.current, undefined);
      assert.ok(beta.relays[0].disabled);
      assert.ok(alpha.relays.slice(0, 3).every(line => line.disabled));
      const unavailable = await run([site, '批量切换'], config);
      assert.equal(unavailable.dialogs.at(-1).severity, 'warning');
      await run([site, '启用', /beta \/messages/, done, true], config);
      assert.equal(beta.relays[0].disabled, false);
      assert.equal(beta.current, undefined);
    }
  }
});

test('diagnostics receives just this origin, preserving settings and valid current pointers', async () => {
  const { inspections, commits } = await run([site, '站点诊断']);
  const expected = fixture();
  delete expected.providers.gamma;
  delete expected.providers.alpha.current;
  expected.providers.alpha.relays.pop();
  assert.deepEqual(inspections, [expected]);
  assert.deepEqual(commits, []);
});
