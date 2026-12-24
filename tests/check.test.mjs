import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setLanguage } from '../src/i18n/index.ts';
import { check } from '../src/ui/check.ts';
import { screen } from '../src/ui/navigation.ts';
import { Cancelled } from '../src/core/runtime.ts';

const relay = { id:'a', name:'A', baseUrl:'https://dummy.test/v1', apiKey:'secret-key' };
const registry = { getProviderAuthStatus:()=>({source:'env'}) };

async function run(providers, language='en', modelRegistry=registry) {
  const config = { version:1, providers }, before = structuredClone(config);
  const prompts = [];
  const ui = { select(title,rows) { prompts.push([title,...rows]); } };
  setLanguage(language);
  try {
    await check({ ctx:{ui,modelRegistry}, config, active:new Map(), commit:()=>assert.fail('unexpected write') });
  } finally { setLanguage(); }
  assert.deepEqual(config,before);
  assert.equal(prompts.length,1);
  const text = prompts[0].join('\n');
  assert.doesNotMatch(text,/secret|dummy\.test|X-Private/i);
  return text;
}

test('check distinguishes effective duplicates from variants within each provider, including disabled relays', async ()=>{
  const defaults = { api:'chat', headers:{'X-Private':'secret-header'}, compat:{supportsStore:true} };
  const text = await run({
    first:{ defaults, relays:[relay,
      {...relay,id:'b',name:'B',apiKey:'secret-other'},
      {...relay,id:'c',name:'C',disabled:true,baseUrl:'https://DUMMY.test:443/v1/',api:'chat',headers:{'x-private':'secret-header'}},
      {...relay,id:'d',name:'D',headers:{'X-Private':'secret-different'}},
      {...relay,id:'e',name:'E',compat:{supportsStore:false}},
      {...relay,id:'f',name:'F',api:'other'},
      {...relay,id:'g',name:'G',modelMap:{x:'y'}},
      {...relay,id:'h',name:'H',apiKey:'secret-other'},
      {...relay,id:'i',name:'I',baseUrl:'https://dummy.test/V1'},
    ] },
    second:{ defaults, relays:[relay] },
  });
  assert.match(text,/2 providers · 10 relays/);
  assert.match(text,/#3 C \(disabled\).*Duplicate.*#1 A/);
  assert.match(text,/#8 H.*Duplicate.*#2 B/);
  assert.equal(text.match(/Shared endpoint/g)?.length,5);
  assert.doesNotMatch(text,/#9 I|second \//);
});

test('check scopes duplicate targets to one relay and stale sources to explicit custom catalogs', async ()=>{
  const text = await run({
    custom:{ defaults:{api:'chat'}, models:[{id:'one'},{id:'two'},{id:'direct'}], relays:[
      {...relay,modelMap:{one:'remote'}},
      {...relay,id:'b',name:'B',disabled:true,baseUrl:'http://dummy.test',modelMap:{two:'remote',old:'remote'}},
    ] },
    other:{ relays:[{...relay,modelMap:{unknown:'remote'}}] },
    definitions:{ models:[{id:'standalone',api:'chat'}], relays:[] },
  });
  assert.match(text,/B \(disabled\).*HTTP.*HTTPS/);
  assert.match(text,/B \(disabled\).*two, old map to the same target remote/);
  assert.match(text,/Mapping source old/);
  assert.match(text,/without explicit source mappings: direct\./);
  assert.match(text,/No enabled relay.*standalone/);
  assert.doesNotMatch(text,/other \/|one, two|never used|Mapping source remote/);
});

test('check reports unsafe URLs and auth conflicts in Chinese without echoing inputs or lookup failures', async ()=>{
  const providers = {
    runtime:{ relays:[{...relay,baseUrl:'https://secret:secret@dummy.test/v1'}] },
    stored:{ relays:[{...relay,disabled:true,baseUrl:'HTTP://dummy.test'}] },
    broken:{ relays:[relay] },
  };
  const text = await run(providers,'zh-CN',{getProviderAuthStatus(provider){
    if (provider==='broken') throw new Error('secret-error');
    return {source:provider};
  }});
  assert.match(text,/离线配置检查/);
  assert.match(text,/runtime .*Base URL 无效/);
  assert.match(text,/stored .*停用.*HTTP 明文传输/);
  assert.equal(text.match(/Pi 凭据优先/g)?.length,2);
  assert.match(text,/broken .*无法检查凭据优先级/);
  assert.match(await run({p:{relays:[relay]}},'en',{}),/Cannot check credential precedence/);
});

test('check has empty and clean states and never fetches or commits', async t=>{
  const fetch = t.mock.method(globalThis,'fetch',()=>assert.fail('unexpected network'));
  assert.match(await run({},'zh-CN'),/暂无渠道配置/);
  assert.match(await run({p:{relays:[relay]}}),/No configuration issues found/);
  assert.equal(fetch.mock.callCount(),0);
});

// Exercise the real page loop, including RPC's synthetic Back row and the
// fresh draft that screen() gives check after a cancellation or a commit.
async function navigate(providers, choices, {language='en', inputs=[], confirmations=[], modelRegistry, cancelSave=false}={}) {
  const config = {version:1,providers}, before = structuredClone(config);
  const pages = [], notices = [], saves = [];
  const ctx = {mode:'rpc', hasUI:true, modelRegistry:{...registry,getModelsOfType:()=>[],...modelRegistry}, ui:{
    select(title,rows) {
      pages.push([title,...rows]);
      assert.ok(choices.length,`unexpected selector: ${title}`);
      const match = choices.shift();
      if (!match) return;
      const row = rows.find(s=>match.test(s));
      assert.ok(row,`${match} not found in ${rows}`);
      return row;
    },
    input(){ assert.ok(inputs.length,'unexpected input'); return inputs.shift(); },
    confirm(){ assert.ok(confirmations.length,'unexpected confirmation'); return confirmations.shift(); },
    notify(text,level){ notices.push([text,level]); },
  }};
  const nav = {ctx,snapshot:config,path:[],closed:false};
  setLanguage(language);
  try {
    await screen({ctx,nav,config,active:new Map(),async commit(next){
      saves.push(structuredClone(next));
      if (cancelSave) throw new Cancelled();
      nav.snapshot = structuredClone(next);
    }},'',check);
  } finally { setLanguage(); }
  assert.deepEqual(config,before);
  assert.deepEqual([...choices,...inputs,...confirmations],[]);
  assert.deepEqual(nav.path,[]);
  assert.equal(nav.closed,false);
  return {pages,notices,saves};
}

test('RPC edits the exact disabled relay and rechecks once against the saved snapshot', async ()=>{
  const providers = {other:{relays:[relay]}, p:{relays:[relay,{...relay,id:'b',disabled:true,baseUrl:'http://dummy.test'}]}};
  const {pages,saves,notices} = await navigate(providers,[/#3 A .*HTTP/,/^Edit relay$/,/^Base URL/,undefined],{
    inputs:['https://fixed.test'], confirmations:[true],
  });
  assert.equal(pages.length,4);
  assert.match(pages[0][0],/Nothing is changed automatically/);
  assert.match(pages[1][0],/check runs again/);
  assert.match(pages[2][0],/p \/ A/);
  assert.match(pages[3][1],/No configuration issues/);
  assert.equal(saves.length,1);
  assert.deepEqual(saves[0].providers.p.relays,[relay,{...relay,id:'b',disabled:true,baseUrl:'https://fixed.test'}]);
  assert.deepEqual(saves[0].providers.other,providers.other);
  assert.equal(notices[0][1],'info');
});

test('mapping jump preserves the existing removal confirmation and refreshes stale findings', async ()=>{
  const providers = {p:{defaults:{api:'chat'},models:[{id:'one'}],relays:[
    {...relay,modelMap:{one:'remote',old:'remote'}},
  ]}};
  const {pages,saves} = await navigate(providers,[/same target/,/^Model mapping/,/^old →/,/Mapping source old/,/^Model mapping/,/^old →/,undefined],{
    inputs:['',''], confirmations:[false,true],
  });
  assert.deepEqual(pages[3],pages[0]);
  assert.equal(saves.length,1);
  assert.deepEqual(saves[0].providers.p.relays[0].modelMap,{one:'remote'});
  assert.match(pages.at(-1)[1],/No configuration issues/);
});

test('duplicate findings inspect either exact relay without a global picker, network or secrets', async t=>{
  const fetch = t.mock.method(globalThis,'fetch',()=>assert.fail('unexpected network'));
  const providers = {other:{relays:[relay]}, p:{relays:[relay,{...relay,id:'b',disabled:true}]}};
  const {pages,saves,notices} = await navigate(providers,[/Duplicate/,/^Inspect.*configuration$/,/← Back/,/Duplicate/,/^Inspect.*#2/,undefined,undefined]);
  assert.match(pages[2][0],/3\. p \/ A · Disabled.*Effective configuration/);
  assert.match(pages[5][0],/2\. p \/ A · Preview.*Effective configuration/);
  assert.deepEqual(pages[6],pages[0]);
  assert.doesNotMatch(JSON.stringify(pages),/dummy\.test|secret/);
  assert.deepEqual([...saves,...notices],[]);
  assert.equal(fetch.mock.callCount(),0);
});

test('provider actions scope the picker, respect Back, and discard a cancelled enable draft', async ()=>{
  const providers = {other:{relays:[relay]}, p:{models:[{id:'one',api:'chat'}],relays:[
    {...relay,disabled:true},{...relay,id:'b',baseUrl:'https://other.test',disabled:true},
  ]}};
  const {pages,saves,notices} = await navigate(providers,[
    /No enabled/,/← Back/, /No enabled/,/^Relay actions/,/← Back/,
    /No enabled/,/^Relay actions/,/^2\./,/^Enable relay/,undefined,
  ],{cancelSave:true});
  assert.equal(pages[4].length,4); // Title, two disabled relays and Back.
  assert.doesNotMatch(JSON.stringify(pages[4]),/\.test|secret/);
  assert.equal(saves.length,1);
  assert.equal(saves[0].providers.p.relays[0].disabled,true);
  assert.equal(saves[0].providers.p.relays[1].disabled,undefined);
  assert.deepEqual(pages.at(-1),pages[0]);
  assert.deepEqual(notices,[]);
});

test('a provider with no relays offers Add only and allows cancelling before creating anything', async ()=>{
  const providers = {p:{models:[{id:'one',api:'chat'}],relays:[]}};
  const {pages,saves,notices} = await navigate(providers,[/No enabled/,/^Add relay/,undefined],{
    modelRegistry:{getAll:()=>[]}, inputs:[undefined],
  });
  assert.deepEqual(pages[1].slice(1),['Add relay','← Back']);
  assert.deepEqual(pages[2],pages[0]);
  assert.deepEqual([...saves,...notices],[]);
});

test('provider mapping opens only the chosen relay and input cancellation leaves findings intact', async ()=>{
  const providers = {p:{models:[{id:'one',api:'chat'}],relays:[relay,
    {...relay,id:'b',name:'Backup',baseUrl:'https://other.test'},
  ]}};
  const {pages,saves,notices} = await navigate(providers,[/without explicit/,/^Model mapping/,/^2\. Backup/,/^one$/,undefined],{
    inputs:[undefined],
  });
  assert.match(pages[3][0],/Backup/);
  assert.deepEqual(pages.at(-1),pages[0]);
  assert.deepEqual([...saves,...notices],[]);
});

test('redacted findings remain distinct in RPC and cancelling the action does not open an editor', async ()=>{
  const providers = {p:{models:[{id:'one',api:'chat'}],relays:[
    {...relay,name:'sk-secret',modelMap:{'sk-secret-a':'one','sk-secret-b':'two'}},
  ]}};
  const {pages,saves,notices} = await navigate(providers,[/Mapping source/,/← Back/,undefined]);
  assert.notEqual(pages[0][1],pages[0][2]);
  assert.doesNotMatch(JSON.stringify(pages),/secret|dummy\.test/);
  assert.deepEqual(pages[2],pages[0]);
  assert.deepEqual([...saves,...notices],[]);
});

test('Chinese credential help and inspection failures are localized and redacted', async ()=>{
  const {pages,saves,notices} = await navigate({p:{relays:[relay]}},[/凭据优先/,/^查看生效配置/,undefined],{
    language:'zh-CN', modelRegistry:{getProviderAuthStatus:()=>({source:'stored'}),getModelsOfType(){throw new Error('secret');}},
  });
  assert.match(pages[1][0],/手动核对凭据/);
  assert.match(notices[0][0],/无法读取 Pi 模型目录/);
  assert.doesNotMatch(JSON.stringify([pages,notices]),/secret|dummy\.test/);
  assert.deepEqual(pages[2],pages[0]);
  assert.deepEqual(saves,[]);
});
