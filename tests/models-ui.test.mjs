import { test } from 'node:test';
import assert from 'node:assert/strict';
import { manageModels } from '../src/ui/models.ts';
import { inspect } from '../src/ui/inspect.ts';
import { setLanguage } from '../src/i18n/index.ts';
import { modelText as t } from '../src/i18n/models.ts';

const relay = { id:'r', name:'Main', baseUrl:'https://example.org/private-path', apiKey:'private-key' };
const config = (group = {}, version = 2) => ({ version, providers:{ p:{ current:'r', relays:[relay], ...group } } });
function session(choices, {inputs = [], editor, confirm = true, models = []} = {}) {
  const calls = [], commits = [];
  const ctx = {
    modelRegistry:{getModelsOfType(type, provider) {
      assert.equal(provider, 'p');
      return models.filter(m => (m.type ?? 'chat') === type);
    }},
    ui:{
      async select(title, options) {
        calls.push(title, ...options);
        const pick = choices.shift();
        if (pick === undefined) return;
        const result = options.find(s => typeof pick === 'string' ? pick === s : pick.test(s));
        assert.ok(result, `${pick} not in ${options}`);
        return result;
      },
      async input() { return inputs.shift(); },
      async editor(title, draft) { calls.push(title, draft); return editor?.(draft); },
      async confirm(...args) { calls.push(...args); return confirm; },
      notify(text) { calls.push(text); },
    },
  };
  return {ctx, calls, commits, async run(original) {
    const before = structuredClone(original);
    await manageModels(ctx, original, async (next, reason) => {
      assert.equal(reason, 'edit');
      commits.push(next);
    });
    assert.deepEqual(original, before);
    assert.equal(choices.length, 0);
    return commits[0];
  }};
}

test('adding a typed model upgrades v1 without changing other legacy catalogs', async () => {
  const original = config({}, 1);
  original.providers.other = {relays:[], models:[{id:'old', api:'openai-responses'}]};
  const s = session(['p',t.add,t.image], {inputs:['same','openrouter-images']});
  const next = await s.run(original);
  assert.equal(next.version, 2);
  assert.equal(next.providers.other.modelMode, 'replace');
  assert.equal(next.providers.p.modelMode, 'merge');
  assert.deepEqual(next.providers.p.models, [{type:'image',id:'same',api:'openrouter-images',output:['image']}]);
  const add = session(['p',t.add,t.classifier], {inputs:['same','openai-decisions','4096']});
  const updated = await add.run(next);
  assert.equal(updated.providers.p.models[1].type, 'classifier');
  assert.equal(updated.providers.p.models[1].contextWindow, 4096);
});

test('legacy replacement, mode selection, edit with masked headers and last removal', async () => {
  const old = config({models:[{id:'m', api:'openai-responses'}]}, 1);
  const next = await session(['p',/replace/,t.merge]).run(old);
  assert.equal(next.providers.p.modelMode, 'merge');
  next.providers.p.models[0].headers = {X:'private-header'};
  const edit = session(['p',/^chat \/ m /,t.edit], {editor: draft => JSON.stringify({...JSON.parse(draft), reasoning:true})});
  const edited = await edit.run(next);
  assert.doesNotMatch(edit.calls.join(' '), /private-header/);
  assert.deepEqual(edited.providers.p.models[0], {...next.providers.p.models[0],reasoning:true});
  const removed = await session(['p',/^chat \/ m /,t.remove]).run(edited);
  assert.equal(removed.providers.p.models, undefined);
  assert.notEqual(removed.providers.p.modelMode, 'replace');
});

for (const [type,field] of [['chat','modelOverrides'],['image','imageModelOverrides'],['classifier','classifierModelOverrides']]) {
  test(`${type} overrides can be set and reset, even after the registry entry disappears`, async () => {
    const row = new RegExp(`^${type} / m `);
    const s = session(['p',row,t.override], {models:[{type,id:'m'}], editor:() => '{"name":"Label"}'});
    const next = await s.run(config());
    assert.deepEqual(next.providers.p[field], {m:{name:'Label'}});
    const reset = await session(['p',row,t.reset]).run(next);
    assert.equal(field in reset.providers.p, false);
  });
}

test('cancellation and invalid JSON never commit', async () => {
  const original = config({models:[{id:'m',api:'openai-responses'}]});
  const row = /^chat \/ m /;
  assert.equal(await session(['p',row,t.remove], {confirm:false}).run(original), undefined);
  assert.equal(await session(['p',row,t.edit]).run(original), undefined);
  const invalid = session(['p',row,t.edit], {editor:() => 'private-invalid-json'});
  await assert.rejects(invalid.run(original), {message:t.invalid});
  assert.equal(invalid.commits.length, 0);
});

test('inherit retains inactive definitions and only inspects registry models', async () => {
  const original = config({models:[{id:'local',api:'openai-responses'}], imageModelOverrides:{m:{name:'New'}}});
  const inherited = await session(['p',/merge/,t.inherit]).run(original);
  assert.deepEqual(inherited.providers.p.models, original.providers.p.models);
  const models = [{type:'image', id:'m', api:'openrouter-images', output:['image'], headers:{X:'private'}}];
  const s = session([/Main/,/^image \/ m /], {models});
  await inspect(s.ctx, inherited);
  const output = s.calls.join('\n');
  assert.doesNotMatch(output, /local|private/);
  assert.ok(output.includes(`api: openrouter-images [${t.registry}]`));
  assert.ok(output.includes(`output: image [${t.registry}]`));
  const replacement = await session(['p',/inherit/,t.replace], {models}).run(inherited);
  assert.equal(replacement.providers.p.modelMode, 'replace');
});

test('inspect uses the same API inference and capability defaults as the runtime', async () => {
  const original = config({models:[{id:'m'}], modelOverrides:{m:{reasoning:true}}});
  const s = session([/Main/,/^chat \/ m /], {models:[{id:'base',api:'openai-completions'}]});
  await inspect(s.ctx, original);
  assert.ok(s.calls.includes(`api: openai-completions [${t.registry}]`));
  assert.ok(s.calls.includes(`reasoning: true [${t.patch}]`));
  assert.ok(s.calls.includes(`contextWindow: 128000 [${t.fallback}]`));
});

test('inspect reports effective sources without emitting URLs, secrets, notes or opaque values', async () => {
  const original = config({
    defaults:{headers:{X:'private-default'},api:'openai-completions'},
    relays:[{...relay, api:'openai-responses', note:'private-note', modelMap:{m:'remote'},
      headers:{Authorization:'private-auth'},compat:{chatTemplateKwargs:{token:'private-compat'}}}],
    models:[{id:'m', headers:{Y:'private-model'}, maxTokens:512, samplingParams:{'private-name':'private-params'}}],
    modelOverrides:{m:{maxTokens:1024, inputLimits:{images:{maxPerMessage:3}}, headers:{Z:'$PRIVATE_ENV'}}},
  });
  const before = structuredClone(original);
  for (const language of ['zh-CN','en']) {
    setLanguage(language);
    const s = session([/Main/,/^chat \/ m /], {models:[{id:'virtual',api:'pi-virtual'}]});
    await inspect(s.ctx, original);
    const output = s.calls.join('\n');
    assert.doesNotMatch(output, /private|example\.org|Authorization|virtual/i);
    assert.ok(output.includes(`maxTokens: 1024 [${t.patch}]`));
    assert.ok(output.includes(`inputLimits.images.maxPerMessage: 3 [${t.patch}]`));
    assert.match(output, /samplingParams:/);
    assert.ok(output.includes(`api: openai-responses [${t.relay}]`));
    assert.ok(output.includes(t.custom));
    assert.match(output, /remote/);
  }
  setLanguage();
  assert.deepEqual(original, before);
});
