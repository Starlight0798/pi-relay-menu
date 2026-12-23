import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fmt, setLanguage } from '../src/i18n/index.ts';
import { coreText } from '../src/i18n/core.ts';
import { menuText } from '../src/i18n/menu.ts';
import { profileText } from '../src/i18n/profiles.ts';
import { diagnosticText } from '../src/i18n/diagnostics.ts';
import { transferText } from '../src/i18n/transfer.ts';
import { checkText } from '../src/i18n/check.ts';
import { welcomeText } from '../src/i18n/welcome.ts';

test('English catalogs retain all placeholders and have no untranslated Chinese strings', t => {
  t.after(() => setLanguage());
  for (const catalog of [coreText,menuText,profileText,diagnosticText,transferText,checkText,welcomeText]) {
    setLanguage('zh-CN');
    const zh = {...catalog};
    setLanguage('en');
    for (const [key, value] of Object.entries(zh)) {
      const translation = catalog[key];
      assert.ok(translation?.trim(), key);
      assert.doesNotMatch(translation, /\p{Script=Han}/u, key);
      const tokens = text => (text.match(/\{\d+\}/g) ?? []).sort();
      assert.deepEqual(tokens(translation), tokens(value), key);
    }
  }
});

test('formatting reorders placeholders without expanding user text', () => {
  assert.equal(fmt('{1}: {0}', '$& {1} $1', 3), '3: $& {1} $1');
});
