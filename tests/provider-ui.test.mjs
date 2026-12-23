import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { menu } from '../src/ui/menu.ts';

const api = 'openai-completions';
const relay = {id:'a', name:'A', baseUrl:'https://a.test/v1', apiKey:'secret-relay'};

function fixture(providers) {
  const prompts = [], commits = [];
  let saved = {version:1, providers};
  async function run(command, choices=[], {inputs=[], text, confirm=true}={}) {
    const ui = {
      select(title, options) {
        prompts.push([title, options]);
        const pick = choices.shift();
        return typeof pick === 'number' ? options[pick] : options.find(s=>s.includes(pick));
      },
      input(...args) { prompts.push(args); return inputs.shift(); },
      editor(title, initial) {
        prompts.push([title, initial]);
        return typeof text === 'function' ? text(initial) : text;
      },
      confirm(...args) { prompts.push(args); return confirm; },
      notify(message) { prompts.push(message); },
    };
    await menu({ctx:{ui, modelRegistry:{getAll:()=>[]}}, config:structuredClone(saved), active:new Map(),
      async commit(next, reason) { saved=next; commits.push(reason); },
    }, command);
  }
  return {run, commits, prompts, group:()=>saved.providers.custom};
}

test('add inactive, set defaults and models separately, then map a model before activation', async t=>{
  // The main menu reads the diagnostic cache; never use the real agent directory.
  const old = process.env.PI_CODING_AGENT_DIR;
  const dir = await mkdtemp(join(tmpdir(), 'relay-provider-ui-'));
  process.env.PI_CODING_AGENT_DIR = dir;
  t.after(async ()=>{
    if (old === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = old;
    await rm(dir, {recursive:true, force:true});
  });
  const f = fixture({});
  await f.run('provider');
  assert.match(f.prompts[0], /\/relay add/);
  await f.run('add', [1], {inputs:['custom','A',relay.baseUrl,relay.apiKey,''], confirm:false});
  assert.equal(f.group().current, undefined);
  const defaults = {api, headers:{Authorization:'secret-header'}, compat:{supportsStore:false}};
  await f.run('provider', ['custom','defaults'], {text:JSON.stringify(defaults)});
  const models = [{id:'chat', reasoning:true, input:['text','image'], maxTokens:4096}];
  await f.run('', ['管理线路与设置','配置渠道默认值','custom','models'], {text:JSON.stringify(models)});
  assert.deepEqual(f.commits, [undefined,'edit','edit']);
  assert.deepEqual(f.group().models, models);
  assert.deepEqual(f.group().defaults, defaults);
  await f.run('map', [0,'chat'], {inputs:['vendor/chat']});
  assert.deepEqual(f.group().relays[0].modelMap, {chat:'vendor/chat'});
  assert.equal(f.group().current, undefined);
  await f.run('provider', [0,0], {text:initial=>JSON.stringify({...JSON.parse(initial),api:'openai-responses'})});
  assert.deepEqual(f.group().defaults, {...defaults,api:'openai-responses'});
  assert.doesNotMatch(JSON.stringify(f.prompts), /secret-/);
});

test('cancel, invalid JSON, invalid fields and missing custom protocol never commit', async ()=>{
  const f = fixture({custom:{relays:[{...relay,api}]}});
  await f.run('provider', []);
  await f.run('provider', [0]);
  await f.run('provider', [0,0]);
  await f.run('provider', [0,1], {text:JSON.stringify([{id:'chat',api}]), confirm:false});
  await assert.rejects(f.run('provider', [0,0], {text:'secret-bad-json'}), /^Error: defaults 不是合法 JSON/);
  await assert.rejects(f.run('provider', [0,0], {text:'{"apiKey":"secret-value"}'}), /defaults/);
  await assert.rejects(f.run('provider', [0,1], {text:'{}'}), /数组/);
  await assert.rejects(f.run('provider', [0,1], {text:'[{"id":"chat"}]'}), /defaults.api/);
  assert.deepEqual(f.commits, []);
  assert.doesNotMatch(JSON.stringify(f.prompts), /secret-/);
});

test('clear is confirmed and cannot leave models without an api; per-model api works alone', async ()=>{
  const f = fixture({custom:{relays:[relay], defaults:{api}, models:[{id:'chat'}]}});
  await assert.rejects(f.run('provider', [0,0], {text:'{}'}), /defaults.api/);
  await f.run('provider', [0,1], {text:'[]', confirm:false});
  assert.deepEqual(f.commits, []);
  await f.run('provider', [0,1], {text:'[]'});
  assert.deepEqual(f.group(), {relays:[relay], defaults:{api}});
  await f.run('provider', [0,0], {text:'{}'});
  assert.deepEqual(f.group(), {relays:[relay]});
  await f.run('provider', [0,1], {text:JSON.stringify([{id:'chat',api}])});
  assert.deepEqual(f.group().models, [{id:'chat',api}]);
  assert.deepEqual(f.commits, ['edit','edit','edit']);
});

test('removing the last relay preserves independent definitions but drops empty legacy groups', async ()=>{
  for (const definition of [{defaults:{api}}, {models:[{id:'chat',api}]}, {}]) {
    const f = fixture({custom:{current:relay.id, relays:[relay], ...definition}});
    await f.run('remove', [0]);
    assert.deepEqual(f.group(), Object.keys(definition).length ? {relays:[], ...definition} : undefined);
  }
});
