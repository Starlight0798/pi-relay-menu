import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { link, mkdir, mkdtemp, readdir, rm, stat, symlink, unlink, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { upgradeDraft } from '../src/core/validation.ts';
import { restoreConfig } from '../src/core/transfer.ts';
import { promisify } from 'node:util';
import {
  agentDir, configPath, createBackup, listBackups, loadConfig, readBackup, transact,
} from '../src/core/storage.ts';

const empty = { version: 1, providers: {} };
const relay = id => ({ id, name: id, baseUrl: 'https://example.test/v1', apiKey: 'test-secret' });
const snapshot = () => ({ version: 1, providers: { openai: { current: 'a', relays: ['a', 'b', 'c'].map(relay) } } });
const apply = async () => async () => {};

test.beforeEach(async t => {
  const dir = await mkdtemp(join(tmpdir(), 'relay-storage-'));
  const old = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = join(dir, 'agent');
  t.after(async () => {
    if (old === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = old;
    await rm(dir, { recursive: true, force: true });
  });
});

test('missing config, private creation, and invalid data without secret disclosure', async () => {
  const dir = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = '~/test-agent';
  assert.equal(agentDir(), join(homedir(), 'test-agent'));
  process.env.PI_CODING_AGENT_DIR = dir;
  assert.equal(configPath(), join(dir, 'relay-profiles.json'));
  assert.deepEqual(await loadConfig(), empty);
  assert.deepEqual(await listBackups(), []);
  await transact(empty, snapshot(), undefined, apply);
  assert.deepEqual(await loadConfig(), snapshot());
  if (process.platform !== 'win32') {
    assert.equal((await stat(dir)).mode & 0o777, 0o700);
    assert.equal((await stat(configPath())).mode & 0o777, 0o600);
  }
  for (const data of ['{"test-secret":', '{"providers":"test-secret"}']) {
    await writeFile(configPath(), data);
    await assert.rejects(loadConfig(), e => /配置/.test(e.message) && !e.message.includes('test-secret'));
    await assert.rejects(transact(empty, snapshot(), undefined, apply), /配置/);
  }
});

test('v1 upgrade keeps replacement semantics; restore can roll back and recover v2 references', async () => {
  const original = snapshot();
  original.providers.openai.models = [{ id: 'legacy', api: 'openai-completions' }];
  original.providers.openai.previous = 'b';
  const v1 = await transact(empty, original, undefined, apply);
  const draft = structuredClone(v1);
  upgradeDraft(draft);
  draft.providers.openai.relays[1].apiKey = '$RELAY_KEY';
  const v2 = await transact(v1, draft, undefined, apply);
  assert.equal(v2.providers.openai.modelMode, 'replace');
  assert.deepEqual(await loadConfig(), v2);
  const [upgrade] = await listBackups();
  assert.match(upgrade, /-upgrade\.json$/);
  const restore = async file => transact(await loadConfig(), restoreConfig(await readBackup(file), true), 'restore', apply);
  await restore(upgrade);
  assert.deepEqual(await loadConfig(), original);
  const [rollback] = await listBackups();
  assert.match(rollback, /-restore\.json$/);
  await restore(rollback);
  assert.deepEqual(await loadConfig(), v2);
});

test('stale edits merge by provider, relay, selection and setting; backup precedes apply', async () => {
  const base = await transact(empty, snapshot(), undefined, apply);
  const latest = snapshot();
  latest.providers.openai.relays[0].note = 'other';
  latest.providers.openai.current = 'b';
  latest.providers.other = { relays: [relay('d')] };
  latest.settings = { hideStatus: true };
  await transact(base, latest, undefined, apply);
  const next = snapshot();
  next.providers.openai.relays.pop();
  next.providers.openai.relays[1].favorite = true;
  next.settings = { sort: 'recent' };
  const expected = structuredClone(latest);
  expected.providers.openai.relays.pop();
  expected.providers.openai.relays[1].favorite = true;
  expected.settings.sort = 'recent';
  let applied, before, backup;
  const saved = await transact(base, next, 'remove', async merged => {
    applied = merged;
    before = await loadConfig();
    backup = await readBackup((await listBackups())[0]);
    return async () => {};
  });
  assert.deepEqual(before, latest);
  assert.deepEqual(backup, latest);
  assert.deepEqual(base, snapshot());
  for (const value of [applied, saved, await loadConfig()]) assert.deepEqual(value, expected);
  applied = undefined;
  await transact(base, base, 'edit', async merged => { applied = merged; return async () => {}; });
  assert.deepEqual(applied, expected);
  assert.equal((await listBackups()).length, 1);
});

test('concurrent selection and history are one unit, not mixed across sessions', async () => {
  const base = await transact(empty, snapshot(), undefined, apply);
  const other = snapshot();
  other.providers.openai.current = 'b';
  other.providers.openai.previous = 'a';
  await transact(base, other, undefined, apply);
  const stale = snapshot();
  stale.providers.openai.previous = 'c';
  await assert.rejects(transact(base, stale, undefined, apply));
  const favorite = snapshot();
  favorite.providers.openai.relays[2].favorite = true;
  const saved = await transact(base, favorite, undefined, apply);
  assert.equal(saved.providers.openai.current,'b');
  assert.equal(saved.providers.openai.previous,'a');
  assert.equal(saved.providers.openai.relays[2].favorite,true);
});

test('overlapping changes and invalid snapshots fail before backup or apply', async () => {
  const base = await transact(empty, snapshot(), undefined, apply);
  const latest = snapshot();
  latest.providers.openai.relays[0].note = 'first';
  latest.providers.openai.current = 'b';
  latest.settings = { sort: 'recent' };
  await transact(base, latest, undefined, apply);
  let calls = 0;
  for (const change of [
    c => delete c.providers.openai,
    c => { c.providers.openai.relays[0].note = 'second'; },
    c => { c.providers.openai.current = 'c'; },
    c => c.providers.openai.relays.splice(1, 1),
    c => { c.settings = { sort: 'name' }; },
  ]) {
    const next = snapshot();
    change(next);
    await assert.rejects(transact(base, next, 'edit', async () => { calls++; }), /冲突/);
  }
  const invalid = snapshot();
  invalid.providers.openai.relays.push(relay('a'));
  await assert.rejects(transact(base, invalid, 'edit', async () => { calls++; }), /无效/);
  assert.equal(calls, 0);
  assert.deepEqual(await listBackups(), []);
  assert.deepEqual(await loadConfig(), latest);
});

test('apply failure releases lock; failed atomic replacement rolls back exactly once', async () => {
  await assert.rejects(transact(empty, snapshot(), undefined, async () => { throw Error('test-secret'); }),
    e => /应用/.test(e.message) && !e.message.includes('test-secret'));
  assert.deepEqual(await loadConfig(), empty);
  let rollbacks = 0;
  await assert.rejects(transact(empty, snapshot(), undefined, async () => {
    await mkdir(configPath()); // Force rename to fail even when running as root.
    return async () => { rollbacks++; };
  }), /已回滚/);
  assert.equal(rollbacks, 1);
  assert.deepEqual(await readdir(agentDir()), ['relay-profiles.json']);
});

test('failed migration does not shadow the previous undo snapshot', async () => {
  await transact(empty, snapshot(), 'migration', async () => async () => {});
  const [original] = await listBackups();
  await assert.rejects(transact(snapshot(), empty, 'migration', async () => { throw Error('failed'); }));
  assert.deepEqual((await listBackups()).filter(name => name.endsWith('-migration.json')), [original]);
  assert.deepEqual(await loadConfig(), snapshot());
});
test('backups keep the newest ten, reject traversal, links and invalid contents', async () => {
  const names = [];
  for (let i = 0; i < 12; i++) {
    const config = snapshot();
    config.providers.openai.relays[0].lastUsed = i;
    names.push(await createBackup(config, '../test-secret'));
  }
  assert.deepEqual(await listBackups(), names.slice(2).reverse());
  const name = names.at(-1);
  assert.doesNotMatch(name, /test-secret|[\\/]/);
  assert.equal((await readBackup(name)).providers.openai.relays[0].lastUsed, 11);
  for (const invalid of [names[0], `../${name}`, `..\\${name}`, configPath()]) {
    await assert.rejects(readBackup(invalid), /备份/);
  }
  const dir = `${configPath()}.backups`;
  const path = join(dir, name);
  if (process.platform !== 'win32') {
    assert.equal((await stat(dir)).mode & 0o777, 0o700);
    assert.equal((await stat(path)).mode & 0o777, 0o600);
  }
  await writeFile(path, '{}');
  await assert.rejects(readBackup(name), /无效/);
  await unlink(path);
  await writeFile(configPath(), JSON.stringify(snapshot()));
  await link(configPath(), path);
  await assert.rejects(readBackup(name), /备份/);
  if (process.platform !== 'win32') {
    await unlink(path);
    await symlink(configPath(), path);
    await assert.rejects(readBackup(name), /备份/);
    await rm(dir, { recursive: true });
    await symlink(agentDir(), dir);
    await assert.rejects(createBackup(snapshot(), 'manual'), /备份/);
    await assert.rejects(readBackup(name), /备份/);
  }
});

test('independent Node processes serialize concurrent additions to the same provider', async () => {
  const url = new URL('../src/core/storage.ts', import.meta.url).href;
  await Promise.all(['one', 'two', 'three'].map(id => {
    const next = { version: 1, providers: { openai: { relays: [relay(id)] } } };
    const script = `
      import { transact } from ${JSON.stringify(url)};
      await transact(${JSON.stringify(empty)}, ${JSON.stringify(next)}, undefined, async () => {
        await new Promise(resolve => setTimeout(resolve, 100));
        return async () => {};
      });`;
    return promisify(execFile)(process.execPath, ['--experimental-strip-types', '--input-type=module', '-e', script],
      { env: { ...process.env, PI_CODING_AGENT_DIR: agentDir() }, timeout: 10000 });
  }));
  assert.deepEqual((await loadConfig()).providers.openai.relays.map(r => r.id).sort(), ['one', 'three', 'two']);
});
