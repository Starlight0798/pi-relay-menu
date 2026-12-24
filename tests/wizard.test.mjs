import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setLanguage } from '../src/i18n/index.ts';
import { profileText as p } from '../src/i18n/profiles.ts';
import { diagnosticText as d } from '../src/i18n/diagnostics.ts';
import { welcomeText as w } from '../src/i18n/welcome.ts';
import { add, manage } from '../src/ui/manage.ts';
import { editField } from '../src/ui/wizard.ts';
import { secretInput } from '../src/ui/secret.ts';

const url = 'https://example.test/v1';
const key = 'sk-dummy-private', replacement = 'sk-dummy-other';
const api = 'openai-completions';

function fixture(t, selects, inputs, keys = []) {
  const prompts = [], commits = [];
  const ui = {
    select(title, rows) {
      prompts.push(title, ...rows);
      assert.ok(selects.length, `unexpected select: ${title}`);
      const next = selects.shift();
      if (typeof next === 'number') return rows[next];
      if (next !== undefined) assert.ok(rows.includes(next), next);
      return next;
    },
    input(title) {
      prompts.push(title);
      assert.ok(inputs.length, `unexpected input: ${title}`);
      return inputs.shift();
    },
    custom(build, options) {
      assert.equal(options.blocked.kind, 'auth');
      assert.ok(keys.length);
      const value = keys.shift();
      let result, finished = false;
      const view = build({requestRender() {}}, {fg:(_, text) => text}, {}, answer => {
        result = answer;
        finished = true;
      });
      view.handleInput(`\x1b[200~${value ?? key}\x1b[201~`);
      const rows = view.render(80);
      assert.match(rows.join('\n'), /•/);
      prompts.push(...rows, ...view.render(5), options.blocked.message);
      view.handleInput(value === undefined ? '\x1b' : '\r');
      assert.equal(finished, true);
      return result;
    },
    notify(title) { prompts.push(title); },
    confirm(title, details) { prompts.push(title, details); return false; },
  };
  const config = {version:1, providers:{}};
  const ctx = {mode:'tui', ui, modelRegistry:{getAll:()=>[], getModelsOfType:()=>[]}};
  const menu = {ctx, config, active:new Map(), async commit(next) { commits.push(structuredClone(next)); }};
  t.after(() => {
    setLanguage();
    assert.deepEqual([selects.length, inputs.length, keys.length], [0, 0, 0]);
    for (const secret of [key, replacement]) assert.ok(!prompts.join('\n').includes(secret));
  });
  return {menu, config, prompts, commits};
}

test('new provider: add a chat model, edit key and name, review and switch in one commit', async t => {
  setLanguage('en');
  const {menu, config, prompts, commits} = fixture(t,
    [p.createProvider, p.inherited, api, p.editDetails, 2, p.editDetails, 0, p.saveSwitch],
    ['my-site', 'Test', url, 'chat-id', 'Fast'], [key, replacement]);
  config.providers.other = {relays:[], models:[{id:'legacy', api}]};
  await add(menu);
  assert.equal(commits.length, 1);
  const [saved] = commits;
  assert.equal(saved.version, 2);
  assert.equal(saved.providers.other.modelMode, 'replace');
  assert.equal(config.providers['my-site'], undefined);
  const group = saved.providers['my-site'];
  assert.equal(group.modelMode, 'merge');
  assert.deepEqual(group.models, [{id:'chat-id', api}]);
  const [line] = group.relays;
  assert.equal(line.api, undefined);
  assert.equal(line.apiKey, replacement);
  assert.equal(line.name, 'Fast');
  assert.equal(group.current, line.id);
  assert.ok(line.lastUsed);
  const reviews = prompts.filter(row => row.startsWith(p.review));
  assert.equal(reviews.length, 3);
  assert.match(reviews.at(-1), /my-site \/ Fast/);
  assert.ok(reviews.at(-1).includes(url));
  assert.match(reviews[0], /chat-id · openai-completions/);
});

test('provider picker includes current, configured and registry providers; manual API skips model entry', async t => {
  const {menu, config, prompts, commits} = fixture(t, ['3. registry', p.manualApi, p.saveOnly],
    ['Test', url, 'custom-api'], ['$MY_KEY']);
  config.providers.saved = {relays:[]};
  menu.ctx.model = {provider:'current'};
  menu.ctx.modelRegistry.getAll = () => [{provider:'registry', api}, {provider:'registry', api}];
  await add(menu);
  assert.ok(prompts.some(row => row.startsWith('1. current')));
  assert.ok(prompts.includes('2. saved'));
  assert.equal(prompts.filter(row => row === '3. registry').length, 1);
  const group = commits[0].providers.registry;
  assert.equal(group.current, undefined);
  assert.equal(group.models, undefined);
  assert.equal(group.relays[0].api, 'custom-api');
  assert.equal(group.relays[0].apiKey, '$MY_KEY');
});

test('test before save uses the draft model for diagnostics; declining and cancelling leaves no relay', async t => {
  const {menu, config, prompts, commits} = fixture(t, [p.createProvider, api, p.testDraft, d.modelOption, undefined],
    ['custom', 'Test', url, 'chat-id'], [key]);
  await add(menu);
  assert.ok(prompts.includes(d.manual));
  assert.ok(prompts.some(row => row.includes('custom / Test → https://example.test') && row.includes('chat-id')));
  assert.equal(prompts.filter(row => row.startsWith(p.review)).length, 2);
  assert.deepEqual(commits, []);
  assert.deepEqual(config, {version:1, providers:{}});
});

test('copy goes through review without revealing credentials or modifying the source', async t => {
  const {menu, config, commits} = fixture(t, [p.copyRelay, 0, p.saveOnly], ['Copy']);
  const source = {id:'one', name:'Original', disabled:true, lastUsed:123, apiKey:key, baseUrl:url, headers:{Token:replacement}};
  config.providers.provider = {relays:[source], models:[{id:'chat', api}]};
  await add(menu);
  const [original, copy] = commits[0].providers.provider.relays;
  assert.deepEqual(original, source);
  assert.notEqual(copy.id, source.id);
  assert.equal(copy.apiKey, key);
  assert.equal(copy.name, 'Copy');
  assert.deepEqual(copy.headers, source.headers);
  assert.equal(copy.disabled, undefined);
  assert.equal(copy.lastUsed, undefined);
});

test('blank first model defers setup; cancelling the review discards every edit', async t => {
  const {menu, prompts, config, commits} = fixture(t,
    [p.createProvider, api, p.editModel, undefined], ['custom', 'Test', url, '', 'chat'], [key]);
  await add(menu);
  assert.ok(prompts.some(row => row.includes(p.newProviderHint)));
  assert.ok(prompts.some(row => row.includes('chat · openai-completions')));
  assert.deepEqual(commits, []);
  assert.deepEqual(config, {version:1, providers:{}});
});

test('line management opens remote discovery without committing on declined consent', async t => {
  const {menu, prompts, config, commits} = fixture(t, [p.remoteModels], []);
  const relay = {id:'one', name:'Test', api, baseUrl:url, apiKey:key};
  config.providers.p = {relays:[relay]};
  await manage(menu, {provider:'p', relay});
  assert.ok(prompts.at(-1).includes(url));
  assert.deepEqual(commits, []);
});

test('import shortcut opens the file importer and respects cancellation', async t => {
  const {menu, commits} = fixture(t, [p.importRelay, w.profiles], [undefined]);
  await add(menu);
  assert.deepEqual(commits, []);
});

test('Esc in masked input preserves the old key; RPC warns before visible input', async t => {
  const {menu, prompts} = fixture(t, [2], [replacement], [undefined]);
  const choice = {provider:'p', relay:{name:'Test', baseUrl:url, apiKey:key}};
  assert.equal(await editField(menu.ctx, choice), undefined);
  assert.equal(choice.relay.apiKey, key);
  menu.ctx.mode = 'rpc';
  assert.equal(await secretInput(menu.ctx, p.editKey), replacement);
  assert.ok(prompts.at(-1).startsWith(p.visibleInput));
});
