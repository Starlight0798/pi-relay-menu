import { diagnostics, latencyLabels } from '../diagnostics/index.ts';
import { activate, advanced, choose, label, mapModel, type Menu } from './profiles.ts';
import { add, edit, lineScreen, manage, remove } from './manage.ts';
import { screen, type Navigation } from './navigation.ts';
import { providerSettings } from './provider.ts';
import { sites } from './sites.ts';
import { backups, transfer } from './transfer.ts';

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

async function settings({ctx,config,commit}: Menu) {
  const s = config.settings ??= {};
  const order = {recent:'最近使用',name:'名称',original:'配置顺序'};
  const options = [`状态栏 · ${s.hideStatus?'关闭':'开启'}`, `排序 · ${order[s.sort ?? 'recent']}`, `诊断超时 · ${s.timeoutMs ?? 10000} ms`];
  const selection = await ctx.ui.select('插件设置',options);
  if (!selection) return;
  if (selection===options[0]) s.hideStatus=!s.hideStatus;
  else if (selection===options[1]) {
    const choice=await ctx.ui.select('当前线路和收藏优先，其余按…',Object.values(order));
    if (!choice) return;
    s.sort=(Object.keys(order) as (keyof typeof order)[]).find(key=>order[key]===choice);
  } else {
    const text=await ctx.ui.input('诊断超时（毫秒，1000–60000）');
    if (!text) return;
    s.timeoutMs=Number(text);
  }
  await commit(config);
  ctx.ui.notify('插件设置已保存','info');
}

async function overview(m:Menu) {
  const providers=Object.keys(m.config.providers);
  if (!providers.length) return m.ctx.ui.notify('请先添加线路','info');
  const rows=providers.map(p=>{
    const g=m.config.providers[p], current=m.active.get(p);
    const enabled=g.relays.filter(r=>!r.disabled).length;
    const differs=g.current!==current?.id?' · 与下次启动不同':'';
    return `${p}  /  ${current?.name ?? 'Pi 默认'}  ·  ${enabled}/${g.relays.length} 已启用${differs}`;
  });
  const selected=await m.ctx.ui.select(`全部 Provider · ${providers.length} · 本会话`,rows);
  return selected ? providers[rows.indexOf(selected)] : undefined;
}

const shortcuts = { edit, remove, map:mapModel, advanced, manage };
function lines(m: Menu, action: keyof typeof shortcuts) {
  return screen(m, '管理中转站', async d => {
    const c = await choose(d,'选择线路 · 含停用线路');
    if (!c) return;
    if (action === 'remove') return remove(d,c);
    const title = {edit:'编辑线路', map:'模型映射', advanced:'高级配置', manage:'线路操作'}[action];
    return lineScreen(d,c,title,shortcuts[action]);
  });
}

const tools: Record<string, (m:Menu)=>Promise<void>> = {
  sites: d => sites(d.ctx,d.config,d.active,d.commit,d),
  test: d => diagnostics(d.ctx,d.config),
  transfer: d => transfer(d.ctx,d.config,d.commit),
  backup: d => backups(d.ctx,d.config,d.commit),
  settings, provider:providerSettings,
};

function providers(m:Menu):Promise<void> {
  return screen(m, '全部 Provider', async d => {
    const provider = await overview(d);
    if (provider) await home(d,provider);
  });
}

export async function menu(input: Menu, command:string) {
  const nav: Navigation = {ctx:input.ctx, snapshot:input.config, closed:false, path:[]};
  const m: Menu = {...input, nav, config:structuredClone(input.config), async commit(next,reason) {
    await input.commit(next,reason);
    nav.snapshot = input.snapshot?.() ?? structuredClone(next);
  }};
  const action = command.toLowerCase();
  if (Object.hasOwn(shortcuts,action)) return lines(m,action as keyof typeof shortcuts);
  if (Object.hasOwn(tools,action)) return screen(m,'',tools[action]);
  if (action==='add') return add(m);
  if (action==='overview') return providers(m);
  if (command && !Object.hasOwn(m.config.providers,command)) return m.ctx.ui.notify('找不到该 Provider，请使用 /relay 查看菜单','warning');
  return home(m,command || m.ctx.model?.provider || Object.keys(m.config.providers)[0] || 'openai');
}

function home(parent: Menu, provider: string, query=''):Promise<void> {
  return screen(parent, query ? '搜索结果' : '', async m => {
    const {ctx,config,active}=m;
    const latencies=await latencyLabels(config,()=>ctx.ui.notify('无法读取诊断缓存，本次不显示延迟','warning'));
    const group=config.providers[provider];
    const current=active.get(provider)?.id;
    const sort=config.settings?.sort ?? 'recent';
    const enabled=(group?.relays ?? []).filter(r=>!r.disabled);
    const choices=enabled.filter(r=>matches(query,`${r.name} ${r.baseUrl} ${r.note??''}`)).sort((a,b)=>
      Number(b.id===current)-Number(a.id===current) || Number(!!b.favorite)-Number(!!a.favorite) ||
      (sort==='name'?a.name.localeCompare(b.name):sort==='original'?0:(b.lastUsed??0)-(a.lastUsed??0)));
    const rows=choices.map((relay,i)=>{
      const suffix=latencies.get(`${provider}:${relay.id}`);
      return `${i+1}. ${label({provider,relay},active)}${suffix?' · '+suffix:''}`;
    });
    const actions=[query?'清除搜索':'搜索线路','+ 添加中转站','管理中转站','全部 Provider','站点管理','线路诊断','导入与导出','备份与恢复','插件设置','Provider 设置 · 默认值与自定义模型'];
    if (m.home) {
      m.home.lines = rows.length;
      m.home.ids = [...choices.map(r=>`relay:${r.id}`), ...actions.slice(1).map(a=>`action:${a}`)];
    }
    const visibleActions=ctx.mode==='tui' ? actions.slice(1) : actions;
    const title=`${provider} · ${choices.length}/${enabled.length} 线路 · ${enabled.filter(r=>r.favorite).length} 收藏${query?' · 搜索：'+query:''}`;
    const selected=await ctx.ui.select(title,[...rows,...visibleActions]);
    if (!selected) return;
    const relay=choices[rows.indexOf(selected)];
    if (relay && m.home?.manage) return lineScreen(m,{provider,relay},'线路操作',manage);
    if (relay) return activate(m,{provider,relay});
    switch(actions.indexOf(selected)) {
      case 0: {
        if (query) { query=''; return; }
        const text = (await ctx.ui.input('搜索名称、域名、备注'))?.trim();
        if (text) await home(m,provider,text);
        break;
      }
      case 1: return add(m,provider);
      case 2: return lines(m,'manage');
      case 3: return providers(m);
      default: {
        const key=['sites','test','transfer','backup','settings','provider'][actions.indexOf(selected)-4];
        return screen(m,'',tools[key]);
      }
    }
  });
}
