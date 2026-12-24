import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setLanguage } from '../src/i18n/index.ts';
import { add, edit, manage } from '../src/ui/manage.ts';
import { activate, advanced, label, mapModel } from '../src/ui/profiles.ts';
import { providerSettings } from '../src/ui/provider.ts';

function fixture(t) {
  setLanguage('en');
  t.after(() => setLanguage('zh-CN'));
  const relay = {id:'a', name:'示例', baseUrl:'https://a.test/v1', apiKey:'dummy-key'};
  const group = {relays:[relay], current:relay.id};
  const prompts = [], commits = [], choices = [], inputs = [];
  const ui = {
    select(title, options) {
      prompts.push(title, ...options);
      const choice = choices.shift();
      return typeof choice === 'string' ? options.find(o => o === choice) : options[choice];
    },
    input(title) { prompts.push(title); return inputs.shift(); },
    confirm(title, body) { prompts.push(title, body); return true; },
    notify(message) { prompts.push(message); },
  };
  const menu = {
    ctx:{ui, modelRegistry:{getAll:()=>[]}}, config:{version:1, providers:{custom:group}},
    active:new Map(), async commit(next) { commits.push(next); },
  };
  return {menu, ui, group, choice:{provider:'custom',relay}, prompts, commits, choices, inputs};
}

test('English add and edit prompts preserve user data and warn about key disclosure', async t=>{
  const {menu, choice, prompts, choices, inputs} = fixture(t);
  choices.push(1, 1);
  inputs.push('demo','备用','https://b.test/v1','dummy-key','', 'https://c.test/v1');
  await add(menu);
  assert.equal(menu.config.providers.demo.current, undefined);
  assert.equal(menu.config.providers.demo.relays[0].name, '备用');
  assert.ok(prompts.includes('Added 备用'));
  assert.match(prompts.join('\n'), /stored locally in plain text/);
  await edit(menu, choice);
  assert.ok(prompts.includes('Send the existing API key and headers to the new URL?'));
  assert.doesNotMatch(prompts.join('\n'), /dummy-key/);
});

test('English destructive actions confirm, and disabled labels follow language changes', async t=>{
  const {menu, choice, prompts, choices} = fixture(t);
  choices.push('Disable relay', 'Delete relay');
  await manage(menu, choice);
  assert.ok(prompts.includes('Disable relay'));
  assert.ok(prompts.includes('Disable this relay?'));
  assert.match(prompts.join('\n'), /Other open sessions are not affected/);
  await assert.rejects(activate(menu, choice), /This relay is disabled/);
  setLanguage('zh-CN');
  assert.match(label(choice, menu.active), /^停用 示例/);
  setLanguage('en');
  assert.match(label(choice, menu.active), /^Disabled 示例/);
  await manage(menu, choice);
  assert.ok(prompts.includes('Delete relay'));
  assert.ok(prompts.includes('Delete this relay?'));
  assert.equal(menu.config.providers.custom, undefined);
});

test('English advanced settings errors and model mapping confirmation keep field names and IDs', async t=>{
  const {menu, ui, choice, prompts, choices, inputs} = fixture(t);
  choices.push(1, 0);
  ui.editor = () => '{';
  await assert.rejects(advanced(menu, choice), /headers is not valid JSON/);
  choice.relay.modelMap = {chat:'vendor/chat'};
  inputs.push('');
  await mapModel(menu, choice);
  assert.ok(prompts.includes('示例: Choose a Pi model'));
  assert.ok(prompts.includes('Delete mapping?'));
  assert.ok(prompts.includes('Resume sending chat'));
  assert.equal(choice.relay.modelMap, undefined);
});

test('English provider editor masks and restores headers and validates models', async t=>{
  const {menu, ui, group, prompts, choices, commits} = fixture(t);
  group.defaults = {headers:{Authorization:'dummy-header'}};
  choices.push(0, 0, 0, 1);
  ui.editor = (title, initial) => {
    assert.match(title, /Headers are stored in plain text/);
    assert.doesNotMatch(initial, /dummy-header/);
    assert.ok(title.includes(JSON.parse(initial).headers.Authorization));
    return initial;
  };
  await providerSettings(menu);
  assert.ok(prompts.includes('Save custom / defaults?'));
  assert.match(prompts.join('\n'), /Shared headers will be sent to every relay/);
  assert.deepEqual(commits[0].providers.custom.defaults, group.defaults);
  ui.editor = () => '{}';
  await assert.rejects(providerSettings(menu), /models must be a JSON array/);
  assert.equal(commits.length, 1);
});
