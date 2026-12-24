import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ModelRegistry, ModelRuntime } from '@earendil-works/pi-coding-agent';
import { InMemoryCredentialStore } from '@earendil-works/pi-ai';
import { initialize, makeCommit } from '../src/core/runtime.ts';
import { configPath, listBackups, loadConfig } from '../src/core/storage.ts';
import { sessionDifference, syncSession, useNative } from '../src/ui/native-route.ts';
import { menu as openMenu } from '../src/ui/menu.ts';
import { setLanguage } from '../src/i18n/index.ts';

const disk = () => readFile(configPath(),'utf8');
const save = data => writeFile(configPath(), JSON.stringify(data));
const relays = ['a','b'].map(id => ({ id, name:id.toUpperCase(), baseUrl:`https://${id}.test/v1`, apiKey:`secret-${id}`, lastUsed:42 }));

async function setup(t, provider='openai', group={}) {
  const dir = await mkdtemp(join(tmpdir(),'relay-native-'));
  const old = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = dir;
  t.after(async () => {
    if (old === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = old;
    setLanguage('zh-CN');
    await rm(dir,{recursive:true,force:true});
  });
  await save({version:1,providers:{[provider]:{current:'a',previous:'b',relays,...group}}});
  const rt = await ModelRuntime.create({modelsPath:null, credentials:new InMemoryCredentialStore(), allowModelNetwork:false, refreshOnCreate:false});
  t.after(() => rt.dispose());
  const registry = new ModelRegistry(rt);
  const native = registry.getModelsOfType('chat','openai')[0];
  const prompts = [], calls = [], handlers = {};
  const ctx = { modelRegistry:registry, isIdle:()=>true, ui:{
    notify: message => prompts.push(message), setStatus:(_,text)=>{ctx.status=text;},
    confirm:(...args)=>{prompts.push(args); return true;},
  }};
  const pi = {
    on:(name,fn)=>{handlers[name]=fn;},
    registerProvider:registry.registerProvider.bind(registry), unregisterProvider:registry.unregisterProvider.bind(registry),
    setModel(model){ calls.push(model); ctx.model=model; return true; },
  };
  const runtime = await initialize(pi);
  ctx.model = registry.getModelsOfType('chat',provider)[0];
  handlers.session_start({},ctx);
  async function menu() {
    const base = await loadConfig();
    return {ctx, active:runtime.active, previous:runtime.previous, config:structuredClone(base), commit:makeCommit(runtime,ctx,base)};
  }
  return {ctx, pi, registry, runtime, prompts, calls, menu, native};
}

test('return to native clears only saved selection/history, refreshes a legacy model and respects cancellation',async t=>{
  const f = await setup(t);
  const m = await f.menu();
  const before = await disk();
  assert.equal(sessionDifference(m,'openai'),undefined);
  const confirm = f.ctx.ui.confirm;
  f.ctx.ui.confirm = (...args)=>{confirm(...args);return false;};
  await useNative(m,'openai');
  assert.match(f.prompts[0][1],/磁盘.*\n本会话/);
  assert.equal(await disk(),before);
  assert.equal(f.calls.length,0);
  assert.equal(f.runtime.active.get('openai').id,'a');
  f.ctx.ui.confirm = confirm;
  await useNative(m,'openai');
  assert.deepEqual((await loadConfig()).providers.openai,{relays});
  assert.equal(f.runtime.active.has('openai'),false);
  assert.equal(f.runtime.previous.has('openai'),false);
  assert.equal(f.registry.getRegisteredProviderConfig('openai'),undefined);
  assert.equal(f.ctx.model.baseUrl,f.native.baseUrl);
  assert.equal(f.ctx.status,undefined);
  assert.equal(f.calls.length,1);
  assert.doesNotMatch(JSON.stringify(f.prompts),/secret-/);
});

test('home offers a safe exit even if another instance removed the last provider',async t=>{
  const f = await setup(t);
  await save({version:1,providers:{}});
  const before = await disk();
  f.ctx.ui.select=(title,rows)=>{
    assert.match(title,/本会话.*A/);
    assert.ok(rows.includes('核对已保存的选择'));
    return '核对已保存的选择';
  };
  await openMenu(await f.menu(),'');
  assert.equal(f.runtime.active.size,0);
  assert.equal(f.ctx.model.baseUrl,f.native.baseUrl);
  assert.equal(await disk(),before);
});

test('external selection is opt-in; sync in both directions never rewrites disk or recency',async t=>{
  const f = await setup(t);
  setLanguage('en');
  const data = await loadConfig(), group = data.providers.openai;
  group.current='b'; group.previous='a';
  await save(data);
  let m = await f.menu();
  assert.match(sessionDifference(m,'openai'),/This session: A .*Saved: B/);
  const confirm = f.ctx.ui.confirm;
  f.ctx.ui.confirm = (...args)=>{confirm(...args);return false;};
  await syncSession(m,'openai');
  await useNative(m,'openai');
  assert.match(f.prompts[0][1],/keep this session unchanged/);
  assert.match(f.prompts[1][1],/Disk: B .*\nThis session: A /);
  f.ctx.ui.confirm = confirm;
  m.config.settings={hideStatus:true};
  await m.commit(m.config);
  assert.equal(f.calls.length,0);
  assert.equal(f.ctx.model.baseUrl,relays[0].baseUrl);
  for (const current of ['b',undefined,'a']) {
    if (current) { group.current=current; group.previous=current==='a'?'b':'a'; }
    else { delete group.current; delete group.previous; }
    await save(data);
    const before = await disk();
    m = await f.menu();
    assert.ok(sessionDifference(m,'openai'));
    await syncSession(m,'openai');
    assert.equal(await disk(),before);
    assert.equal(sessionDifference(m,'openai'),undefined);
    assert.equal(f.runtime.previous.get('openai')?.id,group.previous);
    assert.equal(f.ctx.model.baseUrl,relays.find(r=>r.id===current)?.baseUrl ?? f.native.baseUrl);
  }
  assert.deepEqual(await listBackups(),[]);
});

test('same ID: ignore cosmetic changes, but never adopt different credentials, mappings, headers or model settings implicitly',async t=>{
  const f = await setup(t);
  const data = await loadConfig(), group = data.providers.openai;
  Object.assign(group.relays[0],{favorite:true, note:'ok',name:'New',lastUsed:60});
  await save(data);
  assert.equal(sessionDifference(await f.menu(),'openai'),undefined);
  for (const change of [
    ()=>{group.relays[0].apiKey='secret-replaced';},
    ()=>{group.relays[0].modelMap={[f.native.id]:'other'};},
    ()=>{group.defaults={headers:{'X-Token':'secret-header'}};},
    ()=>{group.modelOverrides={[f.native.id]:{maxTokens:789}};},
  ]) {
    change();
    await save(data);
    const m = await f.menu();
    assert.match(sessionDifference(m,'openai'),/设置不同/);
    const before = await disk();
    const edited = structuredClone(m.config);
    edited.providers.openai.relays[0].authHeader=true;
    await assert.rejects(m.commit(edited),/重新选择/);
    assert.equal(await disk(),before);
    await syncSession(m,'openai');
    assert.equal(sessionDifference(m,'openai'),undefined);
    assert.equal(await disk(),before);
  }
  assert.equal(f.ctx.model.maxTokens,789);
  assert.doesNotMatch(JSON.stringify(f.prompts),/secret-/);
});

test('a cosmetic edit on a stale route is saved without installing the other session’s headers',async t=>{
  const f = await setup(t);
  const data = await loadConfig();
  data.providers.openai.relays[0].headers={'X-Token':'other'};
  await save(data);
  const m = await f.menu();
  m.config.providers.openai.relays[0].favorite=true;
  await m.commit(m.config);
  assert.equal((await loadConfig()).providers.openai.relays[0].favorite,true);
  assert.equal(f.registry.getRegisteredProviderConfig('openai').headers,undefined);
  assert.equal(f.calls.length,0);
  assert.ok(sessionDifference(m,'openai'));
});

test('native action clears a different saved relay, but stale native sync cannot undo a later selection',async t=>{
  const f = await setup(t);
  const data = await loadConfig(), group = data.providers.openai;
  delete group.current;
  delete group.previous;
  await save(data);
  const m = await f.menu();
  group.current='b'; group.previous='a';
  await save(data);
  await assert.rejects(syncSession(m,'openai'),/冲突/);
  assert.equal(f.calls.length,0);
  assert.deepEqual(await loadConfig(),data);
  await useNative(await f.menu(),'openai');
  assert.deepEqual((await loadConfig()).providers.openai,{relays});
  assert.equal(f.ctx.model.baseUrl,f.native.baseUrl);
});

test('saved choice or settings changing during confirmation cannot redirect or be overwritten',async t=>{
  const f = await setup(t);
  const data = await loadConfig(), group = data.providers.openai;
  delete group.previous;
  for (const action of [syncSession,useNative]) {
    group.current='b';
    await save(data);
    const m = await f.menu();
    f.ctx.ui.confirm = async ()=>{group.relays[1].apiKey+='-changed';await save(data);return true;};
    await assert.rejects(action(m,'openai'));
    assert.deepEqual(await loadConfig(),data);
    f.ctx.ui.confirm = async ()=>{group.current='a';await save(data);return true;};
    await assert.rejects(action(m,'openai'));
    assert.deepEqual(await loadConfig(),data);
  }
  assert.equal(f.calls.length,0);
  assert.equal(f.runtime.active.get('openai').id,'a');
});

for (const [provider,other] of [['only-relay',true],['openai',false]]) {
  test(`no native ${other?'provider when browsing':'counterpart for current model'}: restore exact registration`,async t=>{
    const f = await setup(t,provider,{models:[{id:'only-here',api:'openai-completions'}]});
    if (other) f.ctx.model=f.native;
    const before = await disk(), snapshot = f.registry.getRegisteredProviderConfig(provider);
    await assert.rejects(useNative(await f.menu(),provider),other?/原生配置中没有/:/无法刷新/);
    assert.equal(await disk(),before);
    assert.deepEqual(f.registry.getRegisteredProviderConfig(provider),snapshot);
    assert.equal(f.runtime.active.get(provider).id,'a');
    assert.equal(f.runtime.previous.get(provider).id,'b');
    assert.equal(f.calls.length,0);
  });
}

test('failed same-ID sync restores the session snapshot, not the newer credentials on disk',async t=>{
  const f = await setup(t);
  const data = await loadConfig();
  data.providers.openai.relays[0].apiKey='secret-new';
  await save(data);
  const before = await disk(), model = f.ctx.model, m = await f.menu();
  const set = f.pi.setModel;
  f.pi.setModel = next=>{set(next);return next===model;};
  await assert.rejects(syncSession(m,'openai'),/无法刷新/);
  assert.equal(f.registry.getRegisteredProviderConfig('openai').apiKey,relays[0].apiKey);
  assert.equal(f.runtime.active.get('openai').apiKey,relays[0].apiKey);
  assert.equal(f.ctx.model,model);
  assert.ok(sessionDifference(m,'openai'));
  assert.equal(await disk(),before);
});

test('write failure after native refresh rolls back registration, model and history',async t=>{
  const f = await setup(t);
  const old = f.ctx.model, snapshot = f.registry.getRegisteredProviderConfig('openai');
  const set = f.pi.setModel;
  f.pi.setModel = async model=>{
    if (model !== old) {
      // Block atomic replacement after registration and before storage.rename.
      await rename(configPath(),`${configPath()}.original`);
      await mkdir(configPath());
    }
    return set(model);
  };
  await assert.rejects(useNative(await f.menu(),'openai'),/已回滚/);
  assert.deepEqual(f.registry.getRegisteredProviderConfig('openai'),snapshot);
  assert.equal(f.ctx.model,old);
  assert.equal(f.calls.length,2);
  assert.equal(f.runtime.active.get('openai').id,'a');
  assert.equal(f.runtime.previous.get('openai').id,'b');
});

test('failed refresh restores model, relay and history; failed rollback is reported without leaking registry errors',async t=>{
  const f = await setup(t);
  const before = await disk(), model = f.ctx.model;
  const set = f.pi.setModel;
  f.pi.setModel = m=>{set(m);return m===model;};
  await assert.rejects(useNative(await f.menu(),'openai'),/无法刷新/);
  assert.equal(f.ctx.model,model);
  assert.equal(f.runtime.active.get('openai').id,'a');
  assert.equal(f.runtime.previous.get('openai').id,'b');
  assert.equal(f.registry.find('openai',model.id).baseUrl,model.baseUrl);
  assert.equal(await disk(),before);
  f.pi.setModel = ()=>{throw Error('secret-token');};
  await assert.rejects(useNative(await f.menu(),'openai'),e=>/回滚均失败/.test(e.message)&&!e.message.includes('secret'));
  assert.equal(await disk(),before);
});
