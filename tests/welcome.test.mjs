import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setLanguage } from '../src/i18n/index.ts';
import { languageLabel } from '../src/i18n/menu.ts';
import { profileText } from '../src/i18n/profiles.ts';
import { transferText } from '../src/i18n/transfer.ts';
import { welcomeText as w } from '../src/i18n/welcome.ts';
import { welcome } from '../src/ui/welcome.ts';

const apiKey = 'dummy-private-key', baseUrl = 'https://relay.test/v1';
const fields = ['p', 'Test', baseUrl, apiKey, ''];

async function run(t, choices, inputs = [], confirmations = [], prepare) {
  const dir = await mkdtemp(join(tmpdir(), 'relay-welcome-'));
  const old = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = dir;
  t.after(async () => {
    setLanguage();
    if (old === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = old;
    await rm(dir, {recursive:true, force:true});
  });
  if (prepare) await prepare(dir);
  const prompts = [], commits = [];
  const ctx = {cwd:dir, ui:{
    select(title, options) {
      prompts.push([title, options]);
      assert.ok(choices.length, 'unexpected selector');
      const answer = choices.shift();
      if (answer !== undefined) assert.ok(options.includes(answer), answer);
      return answer;
    },
    input(...args) { prompts.push(args); return inputs.shift(); },
    confirm(...args) { prompts.push(args); return confirmations.shift(); },
    notify(...args) { prompts.push(args); },
  }};
  const config = {version:1, providers:{}};
  const nav = {ctx, snapshot:config, path:[], closed:false};
  const m = {ctx, config, nav, active:new Map(), async commit(next, reason) {
    nav.snapshot = structuredClone(next);
    commits.push(reason);
  }};
  const saved = await welcome(m, async d => {
    d.config.settings = {language:'en'};
    await d.commit(d.config);
    setLanguage('en');
  });
  assert.deepEqual(nav.path, []);
  assert.deepEqual([choices, inputs, confirmations], [[], [], []]);
  const output = JSON.stringify(prompts);
  assert.ok(!output.includes(apiKey));
  return {saved, nav, commits, output};
}

test('help and language return to welcome; Esc exits without creating a profile', async t => {
  const {saved, nav, commits, output} = await run(t, [w.help, undefined, languageLabel, 'Quick help', undefined, undefined]);
  assert.match(output, /欢迎/);
  assert.ok(output.includes(w.intro));
  assert.match(output, /\$NAME/);
  assert.match(output, /明文/);
  assert.match(output, /Welcome to Relay/);
  assert.match(output, /plain text/);
  assert.match(output, /test before saving/);
  assert.equal(saved, false);
  assert.equal(nav.closed, false);
  assert.deepEqual(commits, [undefined]);
  assert.deepEqual(nav.snapshot.providers, {});
});

for (const switchNow of [false, true]) {
  test(`cancelled add is discarded; save exits welcome (switch: ${switchNow})`, async t => {
    const action = switchNow ? profileText.saveSwitch : profileText.saveOnly;
    const {saved, nav, commits} = await run(t, [w.add, undefined, w.add, action], [...fields, ...fields]);
    assert.equal(saved, true);
    assert.equal(nav.closed, switchNow);
    assert.equal(commits.length, 1);
    assert.equal(nav.snapshot.providers.p.relays.length, 1);
  });
}

test('review lets RPC users configure the first model before leaving welcome', async t => {
  const {saved, nav, commits, output} = await run(t, [w.add, profileText.editModel, profileText.saveOnly],
    [...fields, 'vendor/chat', 'openai-completions']);
  assert.equal(saved, true);
  assert.deepEqual(commits, [undefined]);
  assert.ok(output.includes(profileText.visibleInput));
  assert.ok(output.includes(profileText.review));
  assert.deepEqual(nav.snapshot.providers.p.models, [{id:'vendor/chat', api:'openai-completions'}]);
  assert.equal(nav.snapshot.providers.p.current, undefined);
});

test('Pi shortcut previews warnings, respects rejection, then imports without switching', async t => {
  const models = {providers:{p:{baseUrl, apiKey, models:[], authHeader:true}}};
  const {saved, nav, commits, output} = await run(t, [w.models, w.models], [], [false, true],
    dir => writeFile(join(dir, 'models.json'), JSON.stringify(models)));
  assert.ok(output.includes(w.detected));
  assert.ok(output.includes(transferText.customModels));
  assert.ok(output.includes(transferText.unsupported));
  assert.ok(output.includes(transferText.confirmImport));
  assert.deepEqual(commits, ['import']);
  assert.equal(saved, true);
  assert.equal(nav.closed, false);
  assert.equal(nav.snapshot.providers.p.current, undefined);
  assert.equal(nav.snapshot.providers.p.relays[0].apiKey, apiKey);
});

test('profiles shortcut handles cancelled path and invalid JSON before a confirmed import', async t => {
  const profiles = {version:1, providers:{p:{relays:[{id:'one', name:'Test', baseUrl, apiKey}]}}};
  const {saved, nav, commits, output} = await run(t, [w.profiles, w.profiles, w.profiles],
    [undefined, 'bad.json', 'profiles.json'], [true], async dir => {
      await writeFile(join(dir, 'bad.json'), `{"providers":${apiKey}}`);
      await writeFile(join(dir, 'profiles.json'), JSON.stringify(profiles));
    });
  assert.ok(output.includes(transferText.importFailed));
  assert.ok(output.includes(transferText.preview));
  assert.deepEqual(commits, ['import']);
  assert.equal(saved, true);
  assert.equal(nav.closed, false);
  assert.equal(nav.snapshot.providers.p.relays[0].id, 'one');
});
