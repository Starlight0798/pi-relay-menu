import { copyToClipboard } from '@earendil-works/pi-coding-agent';
import { upgradeDraft, validateConfig } from '../core/validation.ts';
import { diagnostics } from '../diagnostics/index.ts';
import type { Model } from '../diagnostics/probes.ts';
import { diagnosticText } from '../i18n/diagnostics.ts';
import { fmt } from '../i18n/index.ts';
import { profileText } from '../i18n/profiles.ts';
import { remoteText as t } from '../i18n/remote.ts';
import { modeOf } from './models.ts';
import type { Choice, Menu } from './profiles.ts';

export async function remoteAction(m: Menu, {provider,relay}: Choice, remote: Model) {
  const {ctx,config} = m;
  const {ui} = ctx;
  const action = await ui.select(`${remote.id} · ${remote.api}`, [t.add,t.map,t.test,t.copy]);
  if (!action) return;
  if (action === t.copy) {
    // OSC 52 uses stdout, which is reserved for protocol messages in RPC.
    if (ctx.mode === 'rpc') return ui.notify(fmt(diagnosticText.remoteCopyFailed,remote.id),'warning');
    try { await copyToClipboard(remote.id); }
    catch { return ui.notify(fmt(diagnosticText.remoteCopyFailed,remote.id),'warning'); }
    return ui.notify(diagnosticText.remoteCopied,'info');
  }
  if (action === t.test) {
    // A direct test is neither a Pi model lookup nor a saved alias. It must
    // not inherit a same-named model's headers or rewrite the chosen ID.
    await diagnostics(ctx,config,provider,relay.id,remote);
    return;
  }
  const next = structuredClone(config);
  const group = next.providers[provider];
  const line = group.relays.find(r => r.id === relay.id)!;
  const mode = modeOf(next,group);
  const local = (group.models ?? []).filter(model => !model.type || model.type === 'chat');
  const registry = mode === 'replace' ? [] : ctx.modelRegistry.getModelsOfType('chat',provider)
    .filter(model => model.api !== 'pi-virtual');
  const ids = [...new Set([...registry, ...(mode === 'inherit' ? [] : local)].map(model => model.id))];
  if (action === t.add) {
    if (mode === 'inherit' && group.models?.length) return ui.notify(t.dormant,'warning');
    if (ids.includes(remote.id) || Object.hasOwn(line.modelMap ?? {},remote.id)) return ui.notify(t.exists,'warning');
    if (!await ui.confirm(diagnosticText.remoteSave,fmt(t.shared,provider,remote.id,remote.api))) return;
    upgradeDraft(next);
    (group.models ??= []).push({id:remote.id,api:remote.api});
    if (mode !== 'replace') group.modelMode = 'merge';
  } else if (action === t.map) {
    if (!ids.length) return ui.notify(fmt(profileText.noModels,provider),'warning');
    if (remote.api.startsWith('google-')) ui.notify(profileText.googleWarning,'warning');
    const piId = await ui.select(fmt(t.select,remote.id),ids);
    if (!piId || !ids.includes(piId)) return;
    const map = new Map(Object.entries(line.modelMap ?? {}));
    if (!await ui.confirm(t.confirm,fmt(t.changed,provider,relay.name,piId,map.get(piId) ?? t.defaultId,
      piId === remote.id ? t.defaultId : remote.id))) return;
    if (piId === remote.id) map.delete(piId);
    else map.set(piId,remote.id);
    if (map.size) line.modelMap = Object.fromEntries(map);
    else delete line.modelMap;
  } else return;
  await m.commit(validateConfig(next),'edit');
  ui.notify(fmt(t.saved,remote.id),'info');
}
