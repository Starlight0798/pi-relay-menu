import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setLanguage } from '../src/i18n/index.ts';
import { check } from '../src/ui/check.ts';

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
