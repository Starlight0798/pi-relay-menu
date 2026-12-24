import { messages } from './index.ts';

export const remoteText = messages({
  choose: '{0} · 选择站点模型（{1} 个 ID，未验证调用权限）',
  add: '添加为自定义聊天模型', map: '映射到已有 Pi 聊天模型',
  test: '测试此模型 · 真实请求，可能收费', copy: '复制模型 ID',
  exists: '该 ID 已有定义或映射。请用 /relay models 或 /relay map 核对后修改。',
  dormant: '此渠道忽略已有自定义模型。请先在 /relay models 中核对并启用它们。',
  shared: '{0} · {1} · 聊天模型 · {2}\n将用于该渠道的所有线路。列表未验证协议、上下文长度或模型能力。',
  select: '选择 Pi 聊天模型，本站将使用 {0}',
  confirm: '仅更新此线路的模型映射？',
  changed: '{0} / {1} · Pi: {2}\n{3} → {4}',
  defaultId: '使用原 ID', saved: '已保存：{0}',
}, {
  choose: '{0} · Choose a model ({1} IDs, access unverified)',
  add: 'Add a custom chat model', map: 'Map to an existing Pi chat model',
  test: 'Test this model · Live request, charges may apply', copy: 'Copy model ID',
  exists: 'This ID already has a definition or mapping. Review it with /relay models or /relay map before editing.',
  dormant: 'This provider ignores its existing custom models. Review and enable them in /relay models first.',
  shared: '{0} · {1} · Chat · {2}\nShared by all relays of this provider. The list does not verify protocol, context size or capabilities.',
  select: 'Choose a Pi chat model to send as {0} on this relay',
  confirm: 'Update the model mapping for this relay only?',
  changed: '{0} / {1} · Pi: {2}\n{3} → {4}',
  defaultId: 'Use original ID', saved: 'Saved: {0}',
});
