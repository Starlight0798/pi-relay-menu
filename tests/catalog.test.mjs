import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCatalog } from '../src/core/catalog.ts';
import { resolveRelay } from '../src/core/provider.ts';
import { validateConfig } from '../src/core/validation.ts';

const line = { id: 'a', name: 'A', baseUrl: 'https://relay.test/v1', apiKey: 'key' };
const prices = { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 };
const chat = { id: 'same', name: 'Native', api: 'openai-responses', input: ['text'], reasoning: true,
  contextWindow: 10000, maxTokens: 2000, cost: prices, rank: -2, label: 'fast' };
const image = { id: 'same', name: 'Image', type: 'image', api: 'pi-image', input: ['text'], output: ['image'], cost: prices };
const classifier = { id: 'same', name: 'Decision', type: 'classifier', api: 'typesafe-system-one',
  input: ['text'], cost: prices, contextWindow: 500, compat: { imageInput: 'assets' } };

function group(fields, version = 2) {
  return validateConfig({ version, providers: { demo: { relays: [line], ...fields } } }).providers.demo;
}
function catalog(profile, baseline) {
  const registry = { getModelsOfType(type, provider) {
    assert.equal(provider, 'demo');
    return baseline.filter(m => (m.type ?? 'chat') === type);
  } };
  return buildCatalog(registry, 'demo', profile, resolveRelay(profile, profile.relays[0]));
}

test('legacy models replace at startup; v2 merges by (type, id) and inherit skips definitions', () => {
  const fields = { models: [{ id: 'same', api: 'openai-completions' }, { id: 'added', api: 'custom' }] };
  const legacy = group(fields, 1);
  const replaced = catalog(legacy);
  assert.deepEqual(replaced, resolveRelay(legacy, line).catalog);
  assert.deepEqual(replaced, catalog(group({ ...fields, modelMode: 'replace' })));
  assert.deepEqual(replaced.map(m => m.id), ['same', 'added']);
  assert.equal(catalog(group({ ...fields, modelMode: 'inherit' })), undefined);
  const merged = catalog(group(fields), [chat, image, classifier, { ...chat, id: 'virtual', api: 'pi-virtual' }]);
  assert.deepEqual(merged.map(m => m.name), ['same', 'Image', 'Decision', 'added']);
  assert.ok(merged.every(m => m.baseUrl === line.baseUrl));
  assert.equal(merged[0].reasoning, false);
  assert.equal(merged[0].maxTokens, 16384);
  assert.equal(merged[0].contextWindow, 128000);
  assert.deepEqual(merged[0].cost, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
});

test('per-type overrides preserve nested native metadata, without mutating the registry or profiles', () => {
  const baseline = [{ ...chat, inputLimits: { maxRequestBytes: 999, images: { maxPerRequest: 3, resize: { maxWidth: 800 } } },
    thinkingLevelMap: { low: 'low' }, promptCache: { short: 30 }, samplingParams: { top_p: .9 },
    samplingParamsByThinkingLevel: { high: { temperature: .1, top_p: .7 }, low: { top_k: 1 } },
    headers: { 'X-Test': 'original' }, compat: { chatTemplateKwargs: { a: true } } }, image, classifier];
  const profile = group({ modelMode: 'inherit', defaults: { compat: { chatTemplateKwargs: { b: true } } },
    relays: [{ ...line, api: 'custom', authHeader: false, apiKey: '${TOKEN}', compat: { supportsStore: false } }],
    modelOverrides: { same: { cost: { output: 9 }, headers: { 'x-test': 'Bearer $TOKEN' },
      inputLimits: { images: { resize: { maxHeight: 600, jpegQuality: 80 } } },
      thinkingLevelMap: { max: null }, promptCache: { long: 90 }, samplingParams: { temperature: .5 },
      samplingParamsByThinkingLevel: { high: { temperature: .4 } }, compat: { supportsStore: true } },
      missing: { reasoning: false } },
    imageModelOverrides: { same: { output: ['image', 'text'], cost: { imageOutput: 12 } } },
    classifierModelOverrides: { same: { contextWindow: 800, compat: { sendImageOptInHeader: false } } },
  });
  const before = structuredClone([baseline, profile]);
  const [c, i, d, ...extra] = catalog(profile, baseline);
  assert.deepEqual([baseline, profile], before);
  assert.deepEqual(extra, []);
  assert.deepEqual(c, { ...baseline[0], baseUrl: line.baseUrl, api: 'custom', cost: { ...prices, output: 9 },
    inputLimits: { maxRequestBytes: 999, images: { maxPerRequest: 3, resize: { maxWidth: 800, maxHeight: 600, jpegQuality: 80 } } },
    thinkingLevelMap: { low: 'low', max: null }, promptCache: { short: 30, long: 90 },
    samplingParams: { top_p: .9, temperature: .5 }, samplingParamsByThinkingLevel: { high: { temperature: .4, top_p: .7 }, low: { top_k: 1 } },
    headers: { 'x-test': 'Bearer $TOKEN' }, compat: { chatTemplateKwargs: { a: true, b: true }, supportsStore: false } });
  assert.deepEqual(i, { ...image, baseUrl: line.baseUrl, output: ['image','text'], cost: { ...prices, imageOutput: 12 } });
  assert.deepEqual(d, { ...classifier, baseUrl: line.baseUrl, contextWindow: 800, compat: { imageInput: 'assets', sendImageOptInHeader: false } });
});

test('native definitions infer APIs within their type and keep advanced request fields', () => {
  const tier = { inputTokensAbove: 5000, ...prices };
  const models = [{ id: 'same', type: 'chat', inputLimits: { images: { maxPerMessage: 2 } },
    cost: { ...prices, tiers: [tier] }, samplingParams: { top_k: 3 }, headers: { X: '${TOKEN}' } },
    { id: 'same', type: 'image' }, { id: 'same', type: 'classifier', contextWindow: 1024 }];
  const [c, i, d] = catalog(group({ models }), [chat, image, classifier]);
  assert.deepEqual([c.api, i.api, d.api], [chat.api, image.api, classifier.api]);
  for (const [k, value] of Object.entries(models[0])) assert.deepEqual(c[k], value);
  assert.deepEqual(i.output, ['image']);
  assert.throws(() => catalog(group({ models }), [chat]));
});

test('validation rejects unsafe references, malformed native fields and cross-type overrides', () => {
  for (const apiKey of [' !echo secret', '$(echo secret)', '${bad:-secret}']) {
    assert.throws(() => group({ relays: [{ ...line, apiKey }] }));
  }
  for (const fields of [
    { modelMode: 'reset' }, { modelMode: 'replace' }, { relays: [{ ...line, authHeader: 'true' }] },
    { models: [{ id: 'a', headers: { X: '!echo secret' } }] }, { models: [{ id: 'a', baseUrl: line.baseUrl }] },
    { models: [{ id: 'a', type: 'classifier' }] }, { models: [{ id: 'a', type: 'image', api: 'openai-responses' }] },
    { models: [{ id: 'a' }, { id: 'a', type: 'chat' }] }, { modelOverrides: { a: { api: 'custom' } } },
    { modelOverrides: { a: { inputLimits: { images: { resize: { jpegQuality: 101 } } } } } },
    { modelOverrides: { a: { samplingParamsByThinkingLevel: { high: [] } } } },
    { modelOverrides: { a: { cost: { tiers: [{ inputTokensAbove: 30 }] } } } },
    { imageModelOverrides: { a: { headers: { X: ' !echo secret' } } } }, { imageModelOverrides: { a: { output: ['text'] } } },
    { classifierModelOverrides: { a: { compat: { imageInput: 'bad' } } } }, { classifierModelOverrides: { a: { reasoning: true } } },
  ]) assert.throws(() => group(fields), JSON.stringify(fields));
});
