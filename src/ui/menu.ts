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
  const selection = await ctx.ui.select('调整菜单、状态栏和测试超时',options);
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

async function overview(m:Menu, exclude?:string) {
  const providers=Object.keys(m.config.providers).filter(p=>p!==exclude);
  if (!providers.length) return m.ctx.ui.notify('暂无其他渠道。选「添加线路」并输入新渠道名称即可创建。','info');
  const rows=providers.map(p=>{
    const g=m.config.providers[p], current=m.active.get(p);
    const enabled=g.relays.filter(r=>!r.disabled).length;
    const differs=g.current!==current?.id?' · 与下次启动不同':'';
    return `${p}  /  ${current?.name ?? 'Pi 默认'}  ·  ${enabled}/${g.relays.length} 已启用${differs}`;
  });
  const selected=await m.ctx.ui.select('选择渠道查看线路 · 不会切换对话模型',rows);
  return selected ? providers[rows.indexOf(selected)] : undefined;
}

const shortcuts = { edit, remove, map:mapModel, advanced, manage };
function lines(m: Menu, action: keyof typeof shortcuts) {
  return screen(m, '编辑单条线路', async d => {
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

function management(m:Menu) {
  const tasks = [
    {label:'编辑单条线路', hint:'含已停用线路', run:() => lines(m,'manage')},
    {label:'按站点批量修改', hint:'跨渠道切换、换 Key 或改地址', run:() => screen(m,'',tools.sites)},
    {label:'测试线路', hint:'连通性、密钥或模型', run:() => screen(m,'',tools.test)},
    {label:'配置渠道默认值和模型', hint:'影响该渠道的所有线路', run:() => screen(m,'',tools.provider)},
    {label:'导入或导出配置', hint:'迁移配置或脱敏导出', run:() => screen(m,'',tools.transfer)},
    {label:'备份或恢复配置', hint:'创建或还原本机快照', run:() => screen(m,'',tools.backup)},
    {label:'调整菜单和状态栏', hint:'排序、显示和测试超时', run:() => screen(m,'',tools.settings)},
  ];
  return screen(m,'管理线路与设置',async d => {
    const width = Math.max(...tasks.map(t=>t.label.length));
    const rows = tasks.map(t=>`${t.label.padEnd(width,'　')}  ·  ${t.hint}`);
    const selected = await d.ctx.ui.select('选择要做的事', rows);
    if (selected) await tasks[rows.indexOf(selected)].run();
  });
}

function providers(m:Menu, exclude?:string):Promise<void> {
  return screen(m, exclude ? '其他渠道' : '各渠道线路', async d => {
    const provider = await overview(d,exclude);
    if (provider) await home(d,provider,true);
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

function home(parent: Menu, provider: string, browsing=false):Promise<void> {
  let query='';
  return screen(parent, '', async m => {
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
    const search = query ? '清除搜索' : '搜索线路';
    const browse = '查看其他渠道的线路  ›';
    const create = '添加线路  ›';
    const manageSettings = '管理线路与设置  ›';
    const actions = [create,manageSettings];
    if (!browsing) actions.unshift(browse);
    if (ctx.mode!=='tui') actions.unshift(search);
    if (m.home) {
      m.home.lines = rows.length;
      m.home.ids = [...choices.map(r=>`relay:${r.id}`), ...actions.map(a=>`action:${a}`)];
    }
    const title=`为 ${provider} 切换线路 · ${choices.length} 条可选 · ${enabled.filter(r=>r.favorite).length} 收藏${query?' · 搜索：'+query:''}`;
    const selected=await ctx.ui.select(title,[...rows,...actions]);
    if (!selected) return;
    const relay=choices[rows.indexOf(selected)];
    if (relay && m.home?.manage) return lineScreen(m,{provider,relay},'线路操作',manage);
    if (relay) return activate(m,{provider,relay});
    if (selected===create) return add(m,provider);
    if (selected===browse) return providers(m,provider);
    if (selected===manageSettings) return management(m);
    if (selected===search) query = query ? '' : (await ctx.ui.input('搜索名称、域名、备注'))?.trim() ?? '';
  });
}
