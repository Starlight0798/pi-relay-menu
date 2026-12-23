import { randomUUID } from 'node:crypto';
import type { Relay } from '../core/types.ts';
import { checkUrl } from '../core/validation.ts';
import { diagnostics } from '../diagnostics/index.ts';
import { activate, advanced, mapModel, type Choice, type Menu } from './profiles.ts';

export async function add({ctx,config,commit}: Menu, preferred?: string) {
  const ui = ctx.ui;
  const suggested = preferred || ctx.model?.provider || 'openai';
  const input = await ui.input('Provider 名称（回车沿用提示）',suggested);
  if (input === undefined) return;
  const provider=input.trim() || suggested;
  if (provider in Object.prototype) throw new Error('Provider 名称无效');
  const name=(await ui.input('线路名称'))?.trim();
  if (!name) return;
  const baseUrl=(await ui.input('Base URL','https://example.com/v1'))?.trim();
  if (!baseUrl) return;
  checkUrl(baseUrl);
  const apiKey=(await ui.input('新 API Key（输入时可见，明文保存在本机）'))?.trim();
  if (!apiKey) return;
  const api=await ui.input('API 协议（留空继承 Provider）');
  if (api === undefined) return;
  const relay:Relay={id:randomUUID(),name,baseUrl,apiKey};
  if (api.trim()) relay.api=api.trim();
  const group=config.providers[provider]??={relays:[]};
  group.relays.push(relay);
  const hint=group.relays.length===1 && !group.models ? '\n新 Provider 尚无模型？选「否」仅保存，再用 /relay provider 配置默认协议和聊天模型。' : '';
  if (await ui.confirm('立即使用？',`${provider} / ${name}${hint}`)) {
    group.current=relay.id;
    relay.lastUsed=Date.now();
  }
  await commit(config);
  ui.notify(`已添加 ${name}`,'info');
}

export async function edit({ctx,config,commit}:Menu,{provider,relay:r}:Choice) {
  const ui=ctx.ui;
  const fields=[`名称 · ${r.name}`,`Base URL · ${r.baseUrl}`,'API Key · ********',`API 协议 · ${r.api || '继承'}`,`备注 · ${r.note || '无'}`];
  const field=await ui.select(`${provider} / ${r.name} · 选择要修改的字段`,fields);
  if (!field) return;
  const index=fields.indexOf(field);
  const prompt=['名称','Base URL','新 API Key（输入时可见，留空不改）','API 协议（清空恢复继承）','备注（清空删除）'][index];
  const value=(await ui.input(prompt))?.trim();
  if (value === undefined || (index<3 && !value)) return;
  switch (index) {
    case 0: r.name=value; break;
    case 1: {
      checkUrl(value);
      if (value!==r.baseUrl && !await ui.confirm('向新地址发送现有 Key 和请求头？',`${r.baseUrl}\n→ ${value}`)) return;
      r.baseUrl=value;
      break;
    }
    case 2: r.apiKey=value; break;
    case 3:
      if (value) r.api=value;
      else delete r.api;
      break;
    case 4:
      if (value) r.note=value;
      else delete r.note;
      break;
    default: return;
  }
  await commit(config);
  ui.notify(`已更新 ${r.name}`,'info');
}

export async function remove({ctx,config,active,commit}:Menu, {provider,relay:r}:Choice, disable=false) {
  const g=config.providers[provider];
  const action=disable?'停用':'删除';
  const live=active.get(provider)?.id===r.id;
  const note=live || g.current===r.id ? '\n选中线路将取消覆盖，恢复 Pi 原有配置。其他已打开的会话不受影响。' : '';
  if (!await ctx.ui.confirm(`确认${action}？`,`${provider} / ${r.name}\n${r.baseUrl}${note}`)) return;
  if (g.current===r.id) delete g.current;
  if (disable) r.disabled=true;
  else g.relays=g.relays.filter(item=>item.id!==r.id);
  if (!g.relays.length && !g.defaults && !g.models) delete config.providers[provider];
  await commit(config,action+'线路');
  ctx.ui.notify(`已${action} ${r.name}`,'info');
}

export async function manage(m:Menu,c:Choice) {
  const {ctx,config,commit}=m;
  const {provider,relay:r}=c;
  const actions=[r.disabled?'启用':'切换到本站','编辑基本信息与备注','模型 ID 映射','高级配置 · User-Agent / headers / compat','线路诊断',r.favorite?'取消收藏':'收藏置顶','复制线路','删除线路'];
  if (!r.disabled) actions.push('停用线路');
  const action=await ctx.ui.select(`${provider} / ${r.name} · ${r.baseUrl}`,actions);
  if (!action) return;
  switch(actions.indexOf(action)) {
    case 0:
      if (!r.disabled) return activate(m,c);
      delete r.disabled;
      break;
    case 1: return edit(m,c);
    case 2: return mapModel(m,c);
    case 3: return advanced(m,c);
    case 4: return diagnostics(ctx,config,provider,r.id);
    case 5: r.favorite=!r.favorite; break;
    case 6: {
      const name=(await ctx.ui.input('新名称（复制本站全部配置，含 Key）'))?.trim();
      if (!name) return;
      const copy={...structuredClone(r),id:randomUUID(),name};
      delete copy.lastUsed;
      config.providers[provider].relays.push(copy);
      break;
    }
    case 7: return remove(m,c);
    case 8: return remove(m,c,true);
    default: return;
  }
  await commit(config);
  ctx.ui.notify(`已完成：${action}`,'info');
}
