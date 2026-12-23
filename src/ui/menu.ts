import { diagnostics, latencyLabels } from '../diagnostics/index.ts';
import { activate, advanced, choose, label, mapModel, type Menu } from './profiles.ts';
import { add, edit, manage, remove } from './manage.ts';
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

export async function menu(m: Menu, command:string) {
  const {ctx,config,commit,active}=m;
  const action=command.toLowerCase();
  const shortcuts={edit,remove,map:mapModel,advanced,manage};
  if (Object.hasOwn(shortcuts,action)) {
    const c=await choose(m,'选择线路');
    if (c) await shortcuts[action as keyof typeof shortcuts](m,c);
    return;
  }
  const tools:Record<string,()=>Promise<void>>={
    sites:()=>sites(ctx,config,active,commit),
    test:()=>diagnostics(ctx,config),
    transfer:()=>transfer(ctx,config,commit),
    backup:()=>backups(ctx,config,commit),
    settings:()=>settings(m),
    provider:()=>providerSettings(m),
  };
  if (Object.hasOwn(tools,action)) return tools[action]();
  if (action==='add') return add(m);
  let provider=ctx.model?.provider ?? Object.keys(config.providers)[0] ?? 'openai';
  if (action==='overview') {
    const p=await overview(m);
    if (!p) return;
    provider=p;
  } else if (command) {
    if (!Object.hasOwn(config.providers,command)) return ctx.ui.notify('找不到该 Provider，请使用 /relay 查看菜单','warning');
    provider=command;
  }
  const latencies=await latencyLabels(config,()=>ctx.ui.notify('无法读取诊断缓存，本次不显示延迟','warning'));
  let query='';
  for (;;) {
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
    const title=`切换 ${provider} · ${choices.length}/${enabled.length} 线路 · ${enabled.filter(r=>r.favorite).length} 收藏`;
    const selected=await ctx.ui.select(title,[...rows,...actions]);
    if (!selected) return;
    const relay=choices[rows.indexOf(selected)];
    if (relay) return activate(m,{provider,relay});
    switch(actions.indexOf(selected)) {
      case 0: query=query?'':(await ctx.ui.input('搜索名称、域名、备注'))?.trim()??''; break;
      case 1: return add(m,provider);
      case 2: {
        const c=await choose(m,'管理中转站 · 包含停用线路');
        if (c) return manage(m,c);
        break;
      }
      case 3: provider=await overview(m)??provider; query=''; break;
      case 4: return tools.sites();
      case 5: return tools.test();
      case 6: return tools.transfer();
      case 7: return tools.backup();
      case 8: return tools.settings();
      case 9: return tools.provider();
      default: return;
    }
  }
}
