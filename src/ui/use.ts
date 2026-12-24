import type { RelayConfig } from '../core/types.ts';
import { replaceControlCharacters } from '@earendil-works/pi-tui';
import { menuText as t } from '../i18n/menu.ts';
import { activate, type Choice, type Menu } from './profiles.ts';
import { screen } from './navigation.ts';

function enabled(config: RelayConfig): Choice[] {
  return Object.entries(config.providers).flatMap(([provider, group]) =>
    group.relays.filter(r => !r.disabled).map(relay => ({provider, relay})));
}

// Names and provider IDs can both contain spaces. Consider both interpretations
// together so a provider prefix can never silently shadow an exact relay name.
export async function useByName(m: Menu, input: string) {
  const candidates = enabled(m.config).filter(({provider, relay}) =>
    relay.name === input || `${provider} ${relay.name}` === input);
  if (!input || !candidates.length) return m.ctx.ui.notify(input ? t.useMissing : t.useHelp, 'warning');
  if (candidates.length === 1) return activate(m,candidates[0]);
  return screen(m, '', async d => {
    const labels = candidates.map(({provider,relay},i) =>
      `${i+1}. ${provider} / ${relay.name} · ${relay.baseUrl}${relay.note ? ` · ${relay.note}` : ''}`);
    const selected = await d.ctx.ui.select(t.useChoose,labels);
    if (selected) await activate(d,candidates[labels.indexOf(selected)]);
  });
}

export function useCompletions(config: RelayConfig, prefix: string) {
  const values = new Set<string>();
  for (const {provider, relay} of enabled(config)) {
    const value = `use ${provider} ${relay.name}`;
    if (value !== replaceControlCharacters(value) || /[\r\n]/.test(value)) continue;
    if ([value,`use ${relay.name}`].some(v => v.toLowerCase().startsWith(prefix.toLowerCase()))) values.add(value);
  }
  return Array.from(values, value => ({value, label:value}));
}
