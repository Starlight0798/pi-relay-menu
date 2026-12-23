import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CURSOR_MARKER, getKeybindings, stripTerminalSequences, visibleWidth } from '@earendil-works/pi-tui';
import { pick } from '../src/ui/picker.ts';
import { setLanguage } from '../src/i18n/index.ts';

const up = '\x1b[A', down = '\x1b[B', home = '\x1b[H', end = '\x1b[F';
const pgUp = '\x1b[5~', pgDown = '\x1b[6~', esc = '\x1b', enter = '\r';

function open(options, { title = 'Relay › 线路', state = { index: 0, query: '' }, back = false, rows = 24, actions } = {}) {
  let component, renders = 0, finished = false;
  const tui = { terminal: { rows }, requestRender() { renders++; } };
  const theme = { fg: (_, text) => `\x1b[36m${text}\x1b[39m` };
  const ui = { custom: factory => new Promise(resolve => {
    component = factory(tui, theme, getKeybindings(), value => { finished = true; resolve(value); });
    component.focused = true;
  }) };
  const result = pick({ ui }, title, options, state, back, actions);
  return {
    state, result, component, tui,
    get renders() { return renders; },
    get finished() { return finished; },
    send(...keys) { for (const key of keys) component.handleInput(key); },
    view(width = 72) { return component.render(width).map(stripTerminalSequences).join('\n'); },
  };
}

test('English picker localizes filtering, navigation and shortcuts without changing values', async t => {
  setLanguage('en');
  t.after(() => setLanguage());
  const p = open(['1. 线路 A', 'Add relay'], {title:'Relay', back:true, actions:{lines:1}});
  assert.match(p.view(), /Type to filter/);
  assert.match(p.view(), /Enter Switch  Esc Back  → Manage/);
  assert.match(p.view(), /← Back/);
  p.send('z');
  assert.match(p.view(), /No matches/);
  assert.match(p.view(), /Esc Clear/);
  p.send(esc, enter);
  assert.equal(await p.result, '1. 线路 A');
});

test('root wraps, pages by visible rows and supports Home, End and exit', async () => {
  const options = Array.from({ length: 32 }, (_, i) => `线路 ${i}`);
  const p = open(options);
  const view = p.view();
  assert.match(view, /1\/32/);
  assert.match(view, /Esc 退出/);
  assert.doesNotMatch(view, /返回上一级/);
  const page = view.match(/线路 \d+/g).length;
  assert.ok(page > 1 && page < options.length);
  p.send(up);
  assert.equal(p.state.index, 31);
  p.send(down, pgDown);
  assert.equal(p.state.index, page);
  p.send(pgUp);
  assert.equal(p.state.index, 0);
  p.send(end, pgDown);
  assert.match(p.view(), /› 线路 31/);
  p.send(home, pgUp);
  assert.equal(p.state.index, 0);
  assert.ok(p.renders > 0);
  p.send(esc);
  assert.equal(await p.result, undefined);
});

test('explicit back cancels like Esc without mutating or shadowing original choices', async () => {
  const options = Object.freeze(['管理中转站']);
  const p = open(options, { back: true });
  assert.match(p.view(), /管理中转站\n  ← 返回上一级/);
  p.send(up, enter);
  assert.equal(await p.result, undefined);
  const existing = open(['← 返回上一级'], { back: true });
  assert.match(existing.view(), /1\/1/);
  existing.send(enter);
  assert.equal(await existing.result, '← 返回上一级');
  const q = open(options, { back: true });
  q.send(esc);
  assert.equal(await q.result, undefined);
});

test('CJK input and bracketed paste retain original index, query and exact label on reentry', async () => {
  const options = ['甲', '中转 Beta', '乙', '4. ✓ ★ 中转 BEIJING (https://b.test/v1) 备用'];
  const p = open(options);
  p.send('中转', '\x1b[200~be\r\n\x1b[201~', down);
  assert.deepEqual(p.state, { index: 3, query: '中转be' });
  assert.match(p.view(), /2\/2 · 共 4/);
  p.send(enter);
  assert.equal(await p.result, options[3]);
  const q = open(options, { state: p.state });
  assert.match(q.view(), /› 4\. ✓ ★ 中转 BEIJING/);
  q.send('\x7f');
  assert.equal(q.state.query, '中转b');
  q.send(esc);
  assert.deepEqual(q.state, { index: 3, query: '' });
  assert.equal(q.finished, false);
  q.send(esc);
  assert.equal(await q.result, undefined);
});

test('no results cannot be confirmed and Esc clears the filter first', async () => {
  const p = open(['管理中转站'], { back: true });
  p.send('无', up, down, pgDown, end, enter);
  assert.equal(p.finished, false);
  assert.match(p.view(), /无匹配项/);
  p.send(esc, enter);
  assert.equal(await p.result, '管理中转站');
  const empty = open([]);
  empty.send(up, down, enter);
  assert.equal(empty.finished, false);
  empty.send(esc);
  assert.equal(await empty.result, undefined);
});

test('wrapped security details and selected URL remain readable, including paged overflow', async () => {
  const url = 'https://relay.example.org:8443/api/private/v1';
  const title = `Relay › 批量切换\n核对端点\n${url}\nhttps://other.test/v1`;
  const label = `1. ✓ ★ 北京 (${url}/models) 备注`;
  const p = open([label], { title });
  const view = p.view(30).replace(/\s/g, '');
  assert.ok(view.includes(title.replace(/\s/g, '')));
  assert.ok(view.includes(label.replace(/\s/g, '')));
  p.tui.terminal.rows = 10;
  const first = p.view(30);
  assert.match(first, /Tab 详情/);
  let pages = first;
  const total = Number(first.match(/详情 1\/(\d+)/)[1]);
  for (let i = 1; i < total; i++) {
    p.send('\t');
    pages += p.view(30);
  }
  assert.match(pages, /other\.test/);
  assert.match(pages, /models/);
  p.send('\t');
  assert.equal(p.view(30), first);
  p.send(enter);
  assert.equal(await p.result, label);
});

test('IME focus, resize and tiny widths are safe for wide graphemes and ANSI themes', async () => {
  const p = open(['北京👩‍💻线路 é', '上海'], { rows: 2, title: 'Relay › 选择\n核对地址' });
  p.send('北京');
  assert.ok(p.component.render(32).join('').includes(CURSOR_MARKER));
  p.component.focused = false;
  p.component.invalidate();
  assert.ok(!p.component.render(32).join('').includes(CURSOR_MARKER));
  for (const width of [0, 1, 2, 3, 5, 8, 13, 25, 60]) {
    for (const line of p.component.render(width)) assert.ok(visibleWidth(line) <= width, `${width}: ${line}`);
  }
  p.send(enter);
  assert.equal(await p.result, '北京👩‍💻线路 é');
});

test('Tab jumps between tools and lines; Right opens management, never switches', async () => {
  const actions = {lines:12};
  const p = open([...Array.from({length:12},(_,i)=>`线路 ${i}`), '添加','管理'], {actions});
  assert.match(p.view(), /Enter 切换.*→ 管理.*Tab 工具/);
  p.send('\t');
  assert.match(p.view(), /管理与工具.*\n› 添加/);
  assert.equal(p.state.index,12);
  p.send('\t',down,'\x1b[C');
  assert.equal(await p.result,'线路 1');
  assert.equal(actions.manage,true);
});
