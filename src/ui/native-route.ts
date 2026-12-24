import { resolved, routeDraft, sameRoute } from '../core/selection.ts';
import type { Relay } from '../core/types.ts';
import { coreText } from '../i18n/core.ts';
import { fmt } from '../i18n/index.ts';
import { routeText as t } from '../i18n/native-route.ts';
import { close } from './navigation.ts';
import type { Menu } from './profiles.ts';

function label(relay?: Relay) {
  return relay ? `${relay.name} (${relay.baseUrl})` : t.native;
}

export function sessionDifference(m: Menu, provider: string): string | undefined {
  const active = m.active.get(provider), saved = resolved(m.config.providers[provider]);
  if (active && saved ? sameRoute(active,saved) : !active && !saved) return;
  const summary = fmt(t.difference,label(active),label(saved));
  return active?.id === saved?.id ? `${summary} · ${t.changed}` : summary;
}

async function switchRoute(m: Menu, provider: string, native: boolean) {
  const active = m.active.get(provider);
  if (native ? !active : !sessionDifference(m,provider)) return;
  const next = routeDraft(m.config,provider,native);
  const saved = resolved(m.config.providers[provider]);
  const changed = active && saved && active.id === saved.id && !sameRoute(active,saved);
  const prompt = native ? fmt(t.returnPrompt,label(saved),label(active)) : fmt(t.syncPrompt,label(active),label(saved));
  if (!await m.ctx.ui.confirm(fmt(native ? t.returnTitle : t.syncTitle,provider),
    changed ? `${t.changed}\n${prompt}` : prompt)) return;
  if (m.active.get(provider) !== active) throw new Error(coreText.conflict);
  await m.commit(next,`${native ? 'native' : 'sync'}:${provider}`);
  close(m);
  m.ctx.ui.notify(fmt(t.done,provider,native ? t.native : label(saved)),'info');
}

export function useNative(m: Menu, provider: string) {
  return switchRoute(m,provider,true);
}

export function syncSession(m: Menu, provider: string) {
  return switchRoute(m,provider,false);
}
