import test from 'node:test';
import assert from 'node:assert/strict';
import { fmt, language, setLanguage } from '../src/i18n/index.ts';
import { coreText } from '../src/i18n/core.ts';

test('core catalog switches between Chinese and English at property access', () => {
  setLanguage('zh-CN');
  assert.equal(language(), 'zh-CN');
  assert.equal(coreText.invalidBaseUrl, 'Base URL 无效');

  setLanguage('en');
  assert.equal(language(), 'en');
  assert.equal(coreText.invalidBaseUrl, 'Invalid Base URL');
  assert.equal(coreText.configReadFailed, 'Failed to read configuration: {0}');

  setLanguage('zh-CN');
});

test('fmt substitutes indexed values literally', () => {
  assert.equal(fmt('Relay {0}: {1}', 'dummy', 42), 'Relay dummy: 42');
  assert.equal(fmt('literal {0}', '$1'), 'literal $1');
});
