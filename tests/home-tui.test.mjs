import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getKeybindings, stripTerminalSequences, visibleWidth } from '@earendil-works/pi-tui';
import { initTheme, theme } from '../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js';
import { pick } from '../src/ui/picker.ts';
import { setLanguage } from '../src/i18n/index.ts';

function render(options, actions, rows) {
  const state = {index:0, query:''};
  let component;
  const ui = { custom: factory => new Promise(resolve => {
    component = factory({terminal:{rows},requestRender(){}},theme,getKeybindings(),resolve);
    component.focused = true;
  }) };
  const answer = pick({ui},'Relay · openai',options,state,false,actions);
  return {
    state, answer, send:key=>component.handleInput(key),
    view(width) {
      const lines = component.render(width);
      assert.ok(lines.length <= Math.max(4,rows-5),`overflow ${lines.length}/${rows}`);
      for (const line of lines) assert.ok(visibleWidth(line) <= width, `${width}: ${line}`);
      return lines.map(stripTerminalSequences).join('\n');
    },
  };
}
const items = [
  {name:'线路 A',url:'https://alpha.example/openai',current:true,showPath:true,protocol:'openai-responses',mappings:2,note:'🔐 primary',availability:'Model 234ms'},
  {name:'线路 B',url:'https://alpha.example/chat',favorite:true,showPath:true,protocol:'openai-completions',mappings:0,note:'secondary',availability:'Auth failed'},
  {name:'Local',url:'http://localhost:3000/v1',protocol:'openai-completions',availability:'Untested'},
];
const options = [...items.map(item=>`${item.name} ${item.url} ${item.note ?? ''}`),'Add'];

test('compact home: two Pi themes, both languages, resizing, details and HTTP warning',async t=>{
  t.after(()=>setLanguage());
  for (const name of ['dark','light']) {
    initTheme(name,false);
    for (const locale of ['zh-CN','en']) {
      setLanguage(locale);
      for (const rows of [10,16,24,50]) {
        const p=render(options,{lines:3,items},rows);
        for (const width of [1,5,20,38,47,48,64,80,120]) p.view(width);
        if (rows>=24) {
          const view=p.view(100);
          assert.match(view,/✓.*线路 A.*alpha.example\/openai.*234ms/);
          assert.match(view,/★.*线路 B.*alpha.example\/chat.*failed/);
          assert.match(view,/⚠ HTTP/);
          assert.match(view,/https:\/\/alpha.example\/openai/);
          assert.doesNotMatch(view,/https:\/\/alpha.example\/chat/);
          assert.match(view,/🔐 primary/);
          p.send('\x1bOP');
          assert.match(p.view(100),/F3/);
          p.send('\x1b');
        }
        p.send('\x1b');
        assert.equal(await p.answer,undefined);
      }
    }
  }
});

test('filtered actions target original relay; right arrow still edits the filter',async()=>{
  initTheme('dark',false);
  for (const [key,action] of [['\x05','manage'],['\x1bOQ','manage'],['\x1bOR','test'],['\x1bOS','favorite']]) {
    const actions={lines:3,items};
    const p=render(options,actions,24);
    p.send('secondary');
    p.send('\x1b[C');
    assert.match(p.view(80),/Ctrl\+E/);
    assert.equal(actions.manage,undefined);
    assert.equal(p.state.index,1);
    p.send(key);
    assert.equal(await p.answer,options[1]);
    assert.equal(actions[action],true);
  }
});

test('non-selectable headings follow filtering and paging without losing the last row',async()=>{
  initTheme('light',false);
  const options=Array.from({length:15},(_,i)=>`Task ${i}`);
  const sections=options.map((_,i)=>`Section ${Math.floor(i/3)}`);
  const p=render(options,{lines:0,sections},15);
  assert.match(p.view(60),/Section 0/);
  p.send('\x1b[F');
  assert.match(p.view(60),/Section 4[\s\S]*› Task 14/);
  p.send('Section 2');
  assert.match(p.view(60),/Section 2[\s\S]*› Task 6/);
  p.send('\r');
  assert.equal(await p.answer,'Task 6');
});
