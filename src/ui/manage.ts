import { randomUUID } from 'node:crypto';
import type { Relay } from '../core/types.ts';
import { checkUrl } from '../core/validation.ts';
import { selectRelay, forgetRelay } from '../core/selection.ts';
import { diagnostics } from '../diagnostics/index.ts';
import { fmt } from '../i18n/index.ts';
import { profileText as t } from '../i18n/profiles.ts';
import { activate, advanced, mapModel, type Choice, type Menu } from './profiles.ts';
import { close, screen } from './navigation.ts';

export async function add(m: Menu, preferred?: string) {
  const {ctx,config,commit} = m;
  const ui = ctx.ui;
  const suggested = preferred || ctx.model?.provider || 'openai';
  const input = await ui.input(t.providerName,suggested);
  if (input === undefined) return;
  const provider=input.trim() || suggested;
  if (provider in Object.prototype) throw new Error(t.invalidProvider);
  const name=(await ui.input(t.relayName))?.trim();
  if (!name) return;
  const baseUrl=(await ui.input(t.baseUrl,'https://example.com/v1'))?.trim();
  if (!baseUrl) return;
  checkUrl(baseUrl);
  const apiKey=(await ui.input(t.newKey))?.trim();
  if (!apiKey) return;
  const api=await ui.input(t.newApi);
  if (api === undefined) return;
  const relay:Relay={id:randomUUID(),name,baseUrl,apiKey};
  if (api.trim()) relay.api=api.trim();
  const group=config.providers[provider]??={relays:[]};
  group.relays.push(relay);
  const hint=group.relays.length===1 && !group.models ? `\n${t.newProviderHint}` : '';
  const actions = [t.saveSwitch, t.saveOnly];
  const choice = await ui.select(`${fmt(t.addRelay,provider,name)}\n${baseUrl}${hint}`, actions);
  if (!choice) return;
  if (choice === actions[0]) selectRelay(group,relay,m.active.get(provider));
  await commit(config);
  if (choice === actions[0]) close(m);
  ui.notify(fmt(t.added,name),'info');
}

export async function edit({ctx,config,commit}:Menu,{provider,relay:r}:Choice) {
  const ui=ctx.ui;
  const fields=[`${t.name} · ${r.name}`,`${t.baseUrl} · ${r.baseUrl}`,`${t.key} · ********`,`${t.api} · ${r.api || t.inherited}`,`${t.note} · ${r.note || t.none}`];
  const field=await ui.select(fmt(t.chooseField,provider,r.name),fields);
  if (!field) return;
  const index=fields.indexOf(field);
  const prompt=[t.name,t.baseUrl,t.editKey,t.editApi,t.editNote][index];
  const value=(await ui.input(prompt))?.trim();
  if (value === undefined || (index<3 && !value)) return;
  switch (index) {
    case 0: r.name=value; break;
    case 1: {
      checkUrl(value);
      if (value!==r.baseUrl && !await ui.confirm(t.confirmUrl,`${r.baseUrl}\n→ ${value}`)) return;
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
  ui.notify(fmt(t.updated,r.name),'info');
}

export async function remove({ctx,config,active,commit}:Menu, {provider,relay:r}:Choice, disable=false) {
  const g=config.providers[provider];
  const live=active.get(provider)?.id===r.id;
  const note=live || g.current===r.id ? `\n${t.restoreWarning}` : '';
  if (!await ctx.ui.confirm(disable?t.confirmDisable:t.confirmDelete,`${provider} / ${r.name}\n${r.baseUrl}${note}`)) return;
  forgetRelay(g,r.id);
  if (disable) r.disabled=true;
  else g.relays=g.relays.filter(item=>item.id!==r.id);
  if (!g.relays.length && !g.defaults && !g.models && !g.modelOverrides && !g.imageModelOverrides && !g.classifierModelOverrides) delete config.providers[provider];
  await commit(config,'change');
  ctx.ui.notify(fmt(disable?t.disabledRelay:t.deletedRelay,r.name),'info');
}

// Rebind by ID on each redraw: labels, sorting and even existence can change.
export function lineScreen(m: Menu, {provider,relay}: Choice, title: string, render: (m:Menu,c:Choice)=>Promise<void>) {
  return screen(m, title, async draft => {
    const live = draft.config.providers[provider]?.relays.find(r => r.id === relay.id);
    if (live) await render(draft, {provider,relay:live});
  });
}
export async function manage(m:Menu,c:Choice) {
  const {ctx,config,commit}=m;
  const {provider,relay:r}=c;
  const actions=[r.disabled?t.enableRelay:t.switchRelay,t.editDetails,t.setMapping,t.advancedDetails,t.testRelay,r.favorite?t.unfavorite:t.favorite,t.copyRelay,t.deleteRelay];
  if (!r.disabled) actions.push(t.disableRelay);
  const action=await ctx.ui.select(`${provider} / ${r.name} · ${r.baseUrl}`,actions);
  if (!action) return;
  switch(actions.indexOf(action)) {
    case 0:
      if (!r.disabled) return activate(m,c);
      delete r.disabled;
      break;
    case 1: return lineScreen(m, c, t.editRelay, edit);
    case 2: return lineScreen(m, c, t.mapping, mapModel);
    case 3: return lineScreen(m, c, t.advanced, advanced);
    case 4: return screen(m,t.testRelay, d => diagnostics(d.ctx,d.config,provider,r.id));
    case 5: r.favorite=!r.favorite; break;
    case 6: {
      const name=(await ctx.ui.input(t.copyName))?.trim();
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
  ctx.ui.notify(fmt(t.completed,action),'info');
}
