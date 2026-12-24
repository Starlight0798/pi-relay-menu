import { visibleWidth } from '@earendil-works/pi-tui';
import { fmt, language, type Language } from '../i18n/index.ts';
import { menuText as t, languageLabel } from '../i18n/menu.ts';
import { latencyLabels } from '../diagnostics/index.ts';
import { activate, advanced, choose, label, mapModel, type Menu } from './profiles.ts';
import { add, diagnose, edit, lineScreen, manage, remove } from './manage.ts';
import { screen, type Navigation } from './navigation.ts';
import { providerSettings } from './provider.ts';
import { sites } from './sites.ts';
import { backups, transfer } from './transfer.ts';
import { check } from './check.ts';
import { welcome } from './welcome.ts';
import { resolved, sameRoute } from '../core/selection.ts';
import { nativeText as native } from '../i18n/native.ts';
import { listBackups, readBackup } from '../core/storage.ts';
import { restoreConfig } from '../core/transfer.ts';
import { manageModels } from './models.ts';
import { inspect } from './inspect.ts';
import { migrate } from './migration.ts';
import { exportNative } from './native-export.ts';
import { useByName } from './use.ts';
import { sessionDifference, syncSession, useNative } from './native-route.ts';
import { profileText } from '../i18n/profiles.ts';

async function undoMigration({ctx, commit}: Menu) {
  const file = (await listBackups()).find(name => name.endsWith('-migration.json'));
  if (!file) return ctx.ui.notify(native.missing, 'warning');
  const before = restoreConfig(await readBackup(file), true);
  if (!await ctx.ui.confirm(native.undo, `${file}\n${native.warning}`)) return;
  await commit(before, 'restore');
  ctx.ui.notify(native.restored, 'info');
}

export function matches(query: string, text: string) {
  let position = 0;
  const source = text.toLowerCase();
  for (const ch of query.toLowerCase().replace(/\s/g,'')) {
    const index = source.indexOf(ch,position);
    if (index < 0) return false;
    position = index + ch.length;
  }
  return true;
}

const names: Record<Language,string> = {'zh-CN':'简体中文', en:'English'};
async function chooseLanguage({ctx,config,commit}: Menu) {
  const choices = (Object.keys(names) as Language[]).map(id => ({
    id, label: (language() === id ? '✓ ' : '') + names[id],
  }));
  const answer = await ctx.ui.select(languageLabel, choices.map(c=>c.label));
  const id = choices.find(c=>c.label===answer)?.id;
  if (!id || id===language()) return;
  (config.settings ??= {}).language = id;
  await commit(config);
  ctx.ui.notify(t.switched, 'info');
}

async function settings(m: Menu) {
  const {ctx,config,commit} = m;
  const s = config.settings ??= {};
  const order = {recent:t.recent,name:t.name,original:t.original};
  const options = [`${t.status} · ${s.hideStatus?t.off:t.on}`, `${t.sort} · ${order[s.sort ?? 'recent']}`, `${t.timeout} · ${s.timeoutMs ?? 10000} ms`, `${languageLabel} · ${names[language()]}`];
  const selection = await ctx.ui.select(t.preferences,options);
  if (!selection) return;
  if (selection===options[3]) return chooseLanguage(m);
  if (selection===options[0]) s.hideStatus=!s.hideStatus;
  else if (selection===options[1]) {
    const choice=await ctx.ui.select(t.sortPrompt,Object.values(order));
    if (!choice) return;
    s.sort=(Object.keys(order) as (keyof typeof order)[]).find(key=>order[key]===choice);
  } else {
    const text=await ctx.ui.input(t.timeoutPrompt);
    if (!text) return;
    s.timeoutMs=Number(text);
  }
  await commit(config);
  ctx.ui.notify(t.saved,'info');
}

async function overview(m:Menu, exclude?:string) {
  const providers=[...new Set([...Object.keys(m.config.providers), ...m.active.keys()])].filter(p=>p!==exclude);
  if (!providers.length) return m.ctx.ui.notify(t.noOthers,'info');
  const rows=providers.map(p=>{
    const relays=m.config.providers[p]?.relays ?? [], current=m.active.get(p);
    const enabled=relays.filter(r=>!r.disabled).length;
    const differs=sessionDifference(m,p)?t.differs:'';
    return `${p}  /  ${current?.name ?? t.piDefault}  ·  ${enabled}/${relays.length} ${t.enabled}${differs}`;
  });
  const selected=await m.ctx.ui.select(t.overview,rows);
  return selected ? providers[rows.indexOf(selected)] : undefined;
}

const shortcuts = { edit, remove, map:mapModel, advanced, manage };
function lines(m: Menu, action: keyof typeof shortcuts) {
  return screen(m, t.editOne, async d => {
    const c = await choose(d,t.choose);
    if (!c) return;
    if (action === 'remove') return remove(d,c);
    const title = {edit:t.edit, map:t.map, advanced:t.advanced, manage:t.actions}[action];
    return lineScreen(d,c,title,shortcuts[action]);
  });
}

const tools: Record<string, (m:Menu)=>Promise<void>> = {
  sites: d => sites(d.ctx,d.config,d.active,d.commit,d),
  test: d => diagnose(d),
  check,
  transfer: d => transfer(d.ctx,d.config,d.commit),
  backup: d => backups(d.ctx,d.config,d.commit),
  settings, provider:providerSettings,
  migrate: d => migrate(d.ctx,d.config,d.commit),
  models: d => manageModels(d.ctx,d.config,d.commit),
  inspect: d => inspect(d.ctx,d.config),
  export: d => exportNative(d.ctx,d.config),
  undo: undoMigration,
};

function management(m:Menu) {
  return screen(m,()=>t.manage,async d => {
    const special = (key: 'models'|'inspect'|'migrate'|'export'|'undo') => ({
      label:native[key], hint:`/relay ${key}`, run:() => screen(m,'',tools[key]),
    });
    const sections = [
      {heading:t.routes, items:[
        {label:t.editOne, hint:t.disabledHint, run:() => lines(m,'manage')},
        {label:t.site, hint:t.siteHint, run:() => screen(m,'',tools.sites)},
      ]},
      {heading:t.catalogs, items:[
        special('models'),
        {label:t.provider, hint:t.providerHint, run:() => screen(m,'',tools.provider)},
        special('inspect'),
      ]},
      {heading:t.health, items:[
        {label:t.test, hint:t.testHint, run:() => screen(m,'',tools.test)},
        {label:t.check, hint:t.checkHint, run:() => screen(m,'',tools.check)},
      ]},
      {heading:t.data, items:[
        {label:t.transfer, hint:t.transferHint, run:() => screen(m,'',tools.transfer)},
        special('migrate'), special('export'), special('undo'),
        {label:t.backup, hint:t.backupHint, run:() => screen(m,'',tools.backup)},
      ]},
      {heading:t.prefs, items:[
        {label:t.settings, hint:t.settingsHint, run:() => screen(m,'',tools.settings)},
        {label:languageLabel, hint:names[language()], run:() => chooseLanguage(d)},
      ]},
    ];
    const tasks = sections.flatMap(({heading,items}) => items.map(item => ({...item,heading})));
    if (d.home) d.home.sections = tasks.map(task => task.heading);
    const width = Math.max(...tasks.map(task=>visibleWidth(task.label)));
    const rows = tasks.map(({label,hint,heading})=>`${d.ctx.mode==='tui' ? '' : `${heading} › `}${label}${' '.repeat(width-visibleWidth(label))}  ·  ${hint}`);
    const selected = await d.ctx.ui.select(t.task, rows);
    if (selected) await tasks[rows.indexOf(selected)].run();
  });
}

function providers(m:Menu, exclude?:string):Promise<void> {
  return screen(m, () => exclude ? t.others : t.providers, async d => {
    const provider = await overview(d,exclude);
    if (provider) await home(d,provider,true);
  });
}

function previousLine(m: Menu, provider: string) {
  const group = m.config.providers[provider];
  const active = m.active.get(provider);
  if (!group?.previous || !active || active.id !== group.current) return;
  const current = group.relays.find(r => r.id === group.current);
  if (!current || !sameRoute(active,resolved(group,current.id)!)) return;
  const target = group.relays.find(r => r.id === group.previous && !r.disabled);
  const previous = m.previous?.get(provider);
  if (target && previous && sameRoute(previous,resolved(group,target.id)!)) return target;
}

export async function menu(input: Menu, command:string) {
  const nav: Navigation = {ctx:input.ctx, snapshot:input.config, closed:false, path:[]};
  const m: Menu = {...input, nav, config:structuredClone(input.config), async commit(next,reason) {
    await input.commit(next,reason);
    nav.snapshot = input.snapshot?.() ?? structuredClone(next);
  }};
  const action = command.toLowerCase();
  if (/^use\s/i.test(command) || (action==='use' && !Object.hasOwn(m.config.providers,command))) {
    return useByName(m,command.slice(3).trim());
  }
  if (action === 'last') {
    const provider = m.ctx.model?.provider;
    const relay = provider && previousLine(m,provider);
    if (!provider || !relay) return m.ctx.ui.notify(t.noLast,'warning');
    return activate(m,{provider,relay});
  }
  if (!command && !m.active.size && !Object.values(m.config.providers).some(group => group.relays.length)) {
    if (!await welcome(m,chooseLanguage) || nav.closed) return;
    const providers = nav.snapshot.providers;
    const current = m.ctx.model?.provider;
    return home(m, current && providers[current]?.relays.length ? current :
      Object.keys(providers).find(p => providers[p].relays.length) ?? current ?? 'openai');
  }
  if (Object.hasOwn(shortcuts,action)) return lines(m,action as keyof typeof shortcuts);
  if (Object.hasOwn(tools,action)) return screen(m,'',tools[action]);
  if (action==='language') return screen(m,'',async d => {
    await chooseLanguage(d);
    nav.closed = true;
  });
  if (action==='add') return add(m);
  if (action==='overview') return providers(m);
  if (command && !Object.hasOwn(m.config.providers,command) && !m.active.has(command)) return m.ctx.ui.notify(t.unknown,'warning');
  return home(m,command || m.ctx.model?.provider || Object.keys(m.config.providers)[0] || m.active.keys().next().value || 'openai');
}

function home(parent: Menu, provider: string, browsing=false):Promise<void> {
  let query='';
  return screen(parent, '', async m => {
    const {ctx,config,active}=m;
    const latencies=await latencyLabels(config,()=>ctx.ui.notify(t.cache,'warning'));
    const group=config.providers[provider];
    const session = active.get(provider);
    const saved = session && resolved(group,session.id);
    const current = saved && !saved.disabled && sameRoute(session!,saved) ? saved.id : undefined;
    const indicators = current ? active : new Map();
    const sort=config.settings?.sort ?? 'recent';
    const enabled=(group?.relays ?? []).filter(r=>!r.disabled);
    const choices=enabled.filter(r=>matches(query,`${r.name} ${r.baseUrl} ${r.note??''}`)).sort((a,b)=>
      Number(b.id===current)-Number(a.id===current) || Number(!!b.favorite)-Number(!!a.favorite) ||
      (sort==='name'?a.name.localeCompare(b.name):sort==='original'?0:(b.lastUsed??0)-(a.lastUsed??0)));
    const rows=choices.map((relay,i)=>{
      const availability = latencies.get(`${provider}:${relay.id}`);
      return `${i+1}. ${label({provider,relay},indicators,availability)}`;
    });
    const search = query ? t.clearSearch : t.search;
    const browse = `${t.browse}  ›`;
    const create = `${t.add}  ›`;
    const manageSettings = `${t.manage}  ›`;
    const actions = [create,manageSettings];
    if (!browsing) actions.unshift(browse);
    const difference = sessionDifference(m, provider);
    if (active.has(provider)) actions.push(t.native);
    if (difference) actions.unshift(t.sync);
    const prior = previousLine(m,provider);
    const last = prior && fmt(t.last,prior.name,prior.baseUrl);
    if (last) actions.unshift(last);
    if (ctx.mode!=='tui') actions.unshift(search);
    if (m.home) {
      m.home.lines = rows.length;
      const hosts = new Map<string, number>();
      const names = new Map<string, number>();
      for (const relay of choices) {
        const host = new URL(relay.baseUrl).host;
        hosts.set(host,(hosts.get(host) ?? 0) + 1);
        names.set(relay.name,(names.get(relay.name) ?? 0) + 1);
      }
      m.home.items = choices.map((relay,i) => ({
        name:names.get(relay.name)! > 1 ? `${i+1}. ${relay.name}` : relay.name,
        showPath:hosts.get(new URL(relay.baseUrl).host)! > 1,
        url:relay.baseUrl, note:relay.note, favorite:relay.favorite, current:relay.id===current,
        availability:latencies.get(`${provider}:${relay.id}`),
        protocol:relay.api ?? group.defaults?.api ?? t.inherited,
        mappings:Object.keys(relay.modelMap ?? {}).length,
      }));
      m.home.ids = [...choices.map(r=>`relay:${r.id}`), ...actions.map(a=>`action:${a}`)];
    }
    const title = [fmt(t.title,provider,choices.length,enabled.filter(r=>r.favorite).length) + (query?fmt(t.query,query):''),
      difference, !enabled.length && (group?.relays.length ? t.allDisabled : t.noLines)].filter(Boolean).join('\n');
    const selected=await ctx.ui.select(title,[...rows,...actions]);
    if (!selected) return;
    const relay=choices[rows.indexOf(selected)];
    if (relay && m.home?.manage) return lineScreen(m,{provider,relay},t.actions,manage);
    if (relay && m.home?.test) return screen(m,profileText.testRelay, d => diagnose(d,provider,relay.id));
    if (relay && m.home?.favorite) {
      relay.favorite = !relay.favorite;
      await m.commit(config);
      ctx.ui.notify(fmt(profileText.completed,relay.favorite ? profileText.favorite : profileText.unfavorite),'info');
      return;
    }
    if (relay) return activate(m,{provider,relay});
    if (selected===t.native) return useNative(m,provider);
    if (selected===t.sync) return syncSession(m,provider);
    if (selected===last && prior) return activate(m,{provider,relay:prior});
    if (selected===create) return add(m,provider);
    if (selected===browse) return providers(m,provider);
    if (selected===manageSettings) return management(m);
    if (selected===search) query = query ? '' : (await ctx.ui.input(t.searchPrompt))?.trim() ?? '';
  });
}
