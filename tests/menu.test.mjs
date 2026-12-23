import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import extension from '../index.ts';
import { loadConfig, configPath, listBackups } from '../src/core/storage.ts';
import { initialize, makeCommit } from '../src/core/runtime.ts';
import { matches } from '../src/ui/menu.ts';

async function setup(t) {
  const old=process.env.PI_CODING_AGENT_DIR;
  const dir=await mkdtemp(join(tmpdir(),'relay-flow-'));
  process.env.PI_CODING_AGENT_DIR=dir;
  t.after(async()=>{
    if (old===undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR=old;
    await rm(dir,{recursive:true,force:true});
  });
  const a={name:'同名',id:'a',apiKey:'secret-A',baseUrl:'https://a.test/v1',api:'openai-completions',modelMap:{chat:'vendor-id'}};
  const b={name:'同名',id:'b',apiKey:'secret-B',baseUrl:'https://b.test/v1',note:'备用'};
  const data={version:1,providers:{p:{current:'a',relays:[a,b]},q:{current:'b',relays:[b,a]}}};
  await writeFile(configPath(),JSON.stringify(data));
  const handlers={}, registered=new Map(), prompts=[], errors=[];
  let command,status,choices=[],inputs=[],consent=true;
  const model=(provider='p')=>({id:'chat',api:'openai-completions',provider,baseUrl:registered.get(provider)?.baseUrl??'https://default.test'});
  const pi={
    registerCommand(_,opts){command=opts.handler;}, registerShortcut(){}, on(e,f){handlers[e]=f;},
    registerProvider(p,opts){registered.set(p,opts);}, unregisterProvider(p){registered.delete(p);},
    setModel(m){ctx.model=m; return true;},
  };
  const ctx={isIdle:()=>true,model:{...model(),baseUrl:a.baseUrl},modelRegistry:{
    getModelsOfType:(type,p)=>type==='chat'?[model(p)]:[], getRegisteredProviderConfig:p=>registered.get(p),find:model,
  },ui:{
    setStatus(_,value){status=value;},notify(msg,level){prompts.push(msg);if(level==='error')errors.push(msg);},
    confirm(...args){prompts.push(args);return consent;},input(...args){prompts.push(args);return inputs.shift();},
    select(title,options){
      prompts.push([title,options]);
      const match=choices.shift();
      if (typeof match==='number') return options[match];
      if (match) return options.find(s=>s.includes(match));
    },
  }};
  return {ctx,pi,data,handlers,registered,prompts,errors,model,status:()=>status,
    async start(){await extension(pi);await handlers.session_start({},ctx);},
    async run(cmd,picks,answers=[],confirm=true){choices=picks;inputs=answers;consent=confirm;await command(cmd,ctx);},
  };
}

test('startup, model selection and settings keep the footer scoped to the current model',async t=>{
  const f=await setup(t);
  await f.start();
  assert.match(f.status(),/同名 · vendor-id/);
  f.handlers.model_select({model:f.model('q')},f.ctx);
  assert.equal(f.status(),'Relay: 同名');
  f.handlers.model_select({model:f.model('unknown')},f.ctx);
  assert.equal(f.status(),undefined);
  await f.run('', ['管理线路与设置','调整菜单','状态栏']);
  assert.equal(f.status(),undefined);
  assert.equal((await loadConfig()).settings.hideStatus,true);
  assert.deepEqual(f.errors,[]);
});

test('search, overview, duplicate names, cancellation, copy, disabled items, backups and key privacy',async t=>{
  const f=await setup(t);
  await f.start();
  assert.ok(matches('BtS','https://b.test'));
  await f.run('edit',[0,'Base URL'],['https://new.test'],false);
  await f.run('edit',[0,'API 协议'],[undefined]);
  assert.deepEqual(await loadConfig(),f.data);
  await f.run('edit',[1,'名称'],['B']);
  assert.deepEqual((await loadConfig()).providers.p.relays.map(r=>r.name),['同名','B']);
  await f.run('', ['搜索线路',0],['备用']);
  assert.equal(f.registered.get('p').apiKey,'secret-B');
  await f.run('', ['查看其他渠道','q  /','a.test']);
  assert.equal(f.registered.get('q').apiKey,'secret-A');
  await f.run('', ['管理线路与设置','编辑单条线路',1,'复制线路'],['C']);
  await f.run('manage',[1,'停用线路']);
  assert.equal(f.registered.has('p'),false);
  assert.equal((await listBackups()).length,1);
  const g=(await loadConfig()).providers.p;
  assert.equal(g.current,undefined);
  assert.ok(g.relays[1].disabled);
  assert.notEqual(g.relays[2].id,g.relays[1].id);
  await f.run('', ['C (']);
  assert.equal((await loadConfig()).providers.p.current,g.relays[2].id);
  assert.doesNotMatch(JSON.stringify(f.prompts),/secret-/);
  assert.deepEqual(f.errors,[]);
});

test('batch registration failure rolls back every provider and the selected model without leaking errors',async t=>{
  const f=await setup(t);
  const runtime=await initialize(f.pi);
  const next=structuredClone(f.data);
  next.providers.p.current='b';
  next.providers.q.current='a';
  const register=f.pi.registerProvider;
  f.pi.registerProvider=(p,opts)=>{
    if (p==='q' && opts.apiKey==='secret-A') throw Error('secret-A');
    register(p,opts);
  };
  await assert.rejects(makeCommit(runtime,f.ctx,f.data)(next,'change'),e=>/未写入/.test(e.message)&&!e.message.includes('secret-A'));
  assert.deepEqual(await loadConfig(),f.data);
  assert.equal(f.registered.get('p').apiKey,'secret-A');
  assert.equal(f.registered.get('q').apiKey,'secret-B');
  assert.equal(f.ctx.model.baseUrl,'https://a.test/v1');
  assert.equal(runtime.active.get('p').id,'a');
});

test('HTTP requires consent, auth conflicts are not routed through a relay',async t=>{
  const f=await setup(t);
  f.ctx.modelRegistry.getProviderAuthStatus=p=>({source:p==='q'?'stored':'config'});
  await f.start();
  assert.equal(f.registered.has('q'),false);
  assert.match(f.errors[0],/auth.json/);
  await f.run('add',[1],['p','plain','http://insecure.test','dummy',''],false);
  assert.deepEqual(await loadConfig(),f.data);
  assert.match(JSON.stringify(f.prompts),/HTTP 明文/);
});

test('Esc pops only one screen, explicit back works, repeated saves bind the latest draft', async t=>{
  const f=await setup(t);
  await f.start();
  await f.run('', ['管理线路与设置','编辑单条线路',1,'编辑基本','名称','名称','备注',undefined,'删除线路','收藏置顶','← 返回上一级',undefined,'调整菜单','状态栏','排序','名称',undefined,undefined,'b.test'],[undefined,'B','第二次保存'],false);
  const config=await loadConfig();
  const b=config.providers.p.relays[1];
  assert.deepEqual([b.name,b.note,b.favorite,config.providers.p.current],['B','第二次保存',true,'b']);
  assert.deepEqual(config.settings,{hideStatus:true,sort:'name'});
  assert.match(f.prompts.at(-1),/已切换到 B/);
  assert.deepEqual(f.errors,[]);
});

test('cancelled draft never leaks into a later save; add Esc does not implicitly save', async t=>{
  const f=await setup(t);
  await f.start();
  f.ctx.ui.editor=()=>'{"X-Test":"discard"}';
  await f.run('', ['添加线路',undefined,'管理线路与设置','编辑单条线路',0,'高级配置','headers',undefined,'收藏置顶',undefined,undefined,undefined],['p','new','https://new.test','new-key',''],false);
  const {relays}= (await loadConfig()).providers.p;
  assert.equal(relays.length,2);
  assert.equal(relays[0].headers,undefined);
  assert.equal(relays[0].favorite,true);
  assert.deepEqual(f.errors,[]);
});

test('nested provider, site, diagnostics, import and backup screens all return to the caller', async t=>{
  const f=await setup(t);
  await f.start();
  await f.run('', ['查看其他渠道','q  /','管理线路与设置','按站点批量修改',0,'站点诊断',undefined,undefined,undefined,'配置渠道默认值',0,undefined,undefined,'导入或导出',undefined,'备份或恢复',undefined,undefined,undefined,undefined,'管理线路与设置','编辑单条线路',1,'删除线路',0,'切换到此线路']);
  const saved=await loadConfig();
  assert.equal(saved.providers.p.relays.length,1);
  assert.match(f.prompts.at(-1),/已切换到/);
  assert.deepEqual(f.errors,[]);
});

test('home separates channel browsing from global tasks, browsing alone never switches',async t=>{
  const f=await setup(t);
  await f.start();
  await f.run('', ['查看其他渠道',0,undefined,undefined,'管理线路与设置',undefined,undefined]);
  const pages=f.prompts.filter(Array.isArray);
  assert.match(pages[0][0],/为 p 切换线路/);
  assert.deepEqual(pages[0][1].slice(2),['搜索线路','查看其他渠道的线路  ›','添加线路  ›','管理线路与设置  ›']);
  assert.equal(pages[1][1].length,2); // q and back, not p
  assert.match(pages[2][0],/为 q 切换线路/);
  assert.match(pages[5][0],/管理线路与设置/);
  assert.equal(pages[5][1].length,8); // seven tasks and back
  assert.deepEqual(await loadConfig(),f.data);
  assert.deepEqual(f.errors,[]);
});
