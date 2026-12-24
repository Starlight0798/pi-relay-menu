import { randomUUID } from 'node:crypto';
import { forgetRelay } from '../core/selection.ts';
import { diagnostics, type Failure } from '../diagnostics/index.ts';
import { diagnosticText } from '../i18n/diagnostics.ts';
import { nativeText } from '../i18n/native.ts';
import { inspect } from './inspect.ts';
import { fmt } from '../i18n/index.ts';
import { profileText as t } from '../i18n/profiles.ts';
import { activate, advanced, mapModel, type Choice, type Menu } from './profiles.ts';
import { screen } from './navigation.ts';
import { remoteModels } from './remote.ts';
import { editField } from './wizard.ts';

export { add } from './wizard.ts';

export async function edit({ctx,config,commit}:Menu,c:Choice) {
  if (!await editField(ctx,c)) return;
  await commit(config);
  ctx.ui.notify(fmt(t.updated,c.relay.name),'info');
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
// Only saved lines have repair actions. Draft probes in the wizard return to
// review instead, and a site-scoped probe must never commit its filtered config.
export async function diagnose(m:Menu, provider?:string, relayId?:string, scope=m.config) {
  const failures = await diagnostics(m.ctx,scope,provider,relayId);
  if (!failures?.length) return;
  const {ui} = m.ctx;
  let failure: Failure = failures[0];
  if (failures.length > 1) {
    const rows = failures.map((f,i) => `${i+1}. ${f.summary}`);
    const answer = await ui.select(diagnosticText.pickFailure,rows);
    if (!answer) return;
    failure = failures[rows.indexOf(answer)];
  }
  const relay = m.config.providers[failure.provider]?.relays.find(r => r.id === failure.id);
  if (!relay) return;
  const c = {provider:failure.provider,relay};
  const options = [t.editDetails,t.advancedDetails,t.setMapping,nativeText.inspect];
  if (failure.outcome === 'missing' || failure.outcome === 'model') options.unshift(...options.splice(2,1));
  const action = await ui.select(`${failure.summary}\n${failure.hint}`,options);
  if (action === t.editDetails) return edit(m,c);
  if (action === t.advancedDetails) return advanced(m,c);
  if (action === t.setMapping) return mapModel(m,c);
  if (action === nativeText.inspect) return inspect(m.ctx,m.config,{provider:c.provider,relayId:relay.id});
}

export async function manage(m:Menu,c:Choice) {
  const {ctx,config,commit}=m;
  const {provider,relay:r}=c;
  const toggle = r.favorite ? t.unfavorite : t.favorite;
  const actions=[r.disabled?t.enableRelay:t.switchRelay,t.editDetails,t.setMapping,t.remoteModels,t.advancedDetails,t.testRelay,toggle,t.copyRelay];
  if (!r.disabled) actions.push(t.disableRelay);
  actions.push(t.deleteRelay);
  const action=await ctx.ui.select(`${provider} / ${r.name} · ${r.baseUrl}`,actions);
  if (!action) return;
  switch(action) {
    case t.remoteModels: return remoteModels(m,c);
    case t.switchRelay: return activate(m,c);
    case t.enableRelay: delete r.disabled; break;
    case t.editDetails: return lineScreen(m, c, t.editRelay, edit);
    case t.setMapping: return lineScreen(m, c, t.mapping, mapModel);
    case t.advancedDetails: return lineScreen(m, c, t.advanced, advanced);
    case t.testRelay: return screen(m,t.testRelay, d => diagnose(d,provider,r.id));
    case toggle: r.favorite=!r.favorite; break;
    case t.copyRelay: {
      const name=(await ctx.ui.input(t.copyName))?.trim();
      if (!name) return;
      const copy={...structuredClone(r),id:randomUUID(),name};
      delete copy.lastUsed;
      config.providers[provider].relays.push(copy);
      break;
    }
    case t.deleteRelay: return remove(m,c);
    case t.disableRelay: return remove(m,c,true);
    default: return;
  }
  await commit(config);
  ctx.ui.notify(fmt(t.completed,action),'info');
}
