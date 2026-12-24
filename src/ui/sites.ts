import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import type { Relay, RelayConfig, Commit } from '../core/types.ts';
import { selectRelay, forgetRelay } from '../core/selection.ts';
import { diagnostics } from '../diagnostics/index.ts';
import { fmt } from '../i18n/index.ts';
import { transferText as t } from '../i18n/transfer.ts';
import type { Menu } from './profiles.ts';
import { diagnose } from './manage.ts';
import { secretInput } from './secret.ts';
import { close, screen } from './navigation.ts';

type Line = { provider: string; relay: Relay; path: string; current: boolean; active: boolean };

function relayCount(count: number): string {
  return fmt(count === 1 ? t.oneRelay : t.manyRelays, count);
}

function describe({ provider, relay, path, current, active }: Line): string {
  const flags = [active && t.active, current && t.selected, relay.disabled && t.disabled, relay.favorite && '★'];
  return [provider, path, relay.name, `(${relay.id})`, ...flags, relay.note].filter(Boolean).join(' ');
}

// Pi's native select returns the label, so number even identically named choices.
async function multi<T>(ctx: ExtensionContext, title: string, items: T[], label: (item: T) => string): Promise<T[]> {
  const selected = new Set<T>();
  while (true) {
    const rows = items.map((item, i) => `${selected.has(item) ? '[✓]' : '[ ]'} ${i + 1}. ${label(item)}`);
    const all = selected.size === items.length ? t.clearAll : t.selectAll;
    const done = fmt(t.confirmSelection, selected.size);
    const choice = await ctx.ui.select(fmt(t.multiSelect, title), [...rows, all, done]);
    if (!choice) return [];
    if (choice === done) return items.filter(item => selected.has(item));
    if (choice === all) {
      if (selected.size === items.length) selected.clear();
      else for (const item of items) selected.add(item);
    } else {
      const item = items[rows.indexOf(choice)];
      if (!selected.delete(item)) selected.add(item);
    }
  }
}

function byProvider(lines: Line[]): Map<string, Line[]> {
  const groups = new Map<string, Line[]>();
  for (const line of lines) {
    const group = groups.get(line.provider) ?? [];
    group.push(line);
    groups.set(line.provider, group);
  }
  return groups;
}

async function switchLines(ctx: ExtensionContext, lines: Line[]): Promise<Line[]> {
  const groups = byProvider(lines.filter(line => !line.relay.disabled));
  if (!groups.size) {
    ctx.ui.notify(t.noEnabled, 'warning');
    return [];
  }
  const providers = await multi(ctx, t.switchProviders, [...groups.keys()], p => p);
  const result: Line[] = [];
  for (const provider of providers) {
    const variants = groups.get(provider)!;
    if (variants.length === 1) {
      result.push(variants[0]);
      continue;
    }
    const labels = variants.map((line, i) => `${i + 1}. ${describe(line)}`);
    const choice = await ctx.ui.select(fmt(t.chooseRelay, provider), labels);
    if (!choice) return [];
    result.push(variants[labels.indexOf(choice)]);
  }
  return result;
}

function siteConfig(config: RelayConfig, lines: Line[]): RelayConfig {
  const providers = Object.fromEntries([...byProvider(lines)].map(([provider, group]) => {
    const current = group.find(line => line.current)?.relay.id;
    const { current: _saved, previous: _previous, ...rest } = config.providers[provider];
    return [provider, { ...rest, relays: group.map(line => line.relay), ...(current && { current }) }];
  }));
  return { ...config, providers };
}

async function newOrigin(ctx: ExtensionContext, origin: string): Promise<string | undefined> {
  const input = (await ctx.ui.input(t.newOrigin, origin))?.trim();
  if (!input) return;
  if (!/^https?:\/\/[^/\\\s@?#]+\/?$/i.test(input) || !URL.canParse(input)) {
    ctx.ui.notify(t.invalidOrigin, 'error');
    return;
  }
  const target = new URL(input).origin;
  if (target !== origin) return target;
}

export async function sites(ctx: ExtensionContext, config: RelayConfig, active: Map<string, Relay>, commit: Commit, menu?: Menu, selectedOrigin?: string): Promise<void> {
  const groups = new Map<string, Line[]>();
  for (const [provider, profiles] of Object.entries(config.providers)) {
    for (const relay of profiles.relays) {
      const { origin, pathname } = new URL(relay.baseUrl);
      const lines = groups.get(origin) ?? [];
      lines.push({ provider, relay, path: pathname, current: profiles.current === relay.id, active: active.get(provider)?.id === relay.id });
      groups.set(origin, lines);
    }
  }
  if (!groups.size) {
    ctx.ui.notify(t.noSites, 'warning');
    return;
  }
  const entries = [...groups];
  const labels = entries.map(([origin, lines]) =>
    `${origin} · ${relayCount(lines.length)} · ${[...byProvider(lines).keys()].join(t.separator)}${lines.some(l => l.active) ? t.activeSuffix : ''}`);
  if (selectedOrigin && !groups.has(selectedOrigin)) return;
  const site = selectedOrigin ? labels[entries.findIndex(([o]) => o === selectedOrigin)] :
    await ctx.ui.select(t.chooseSite, labels);
  if (!site) return;
  const [origin, lines] = entries[labels.indexOf(site)];
  if (menu && !selectedOrigin) {
    return screen(menu,t.siteActions, d => sites(d.ctx,d.config,d.active,d.commit,d,origin));
  }
  const actions = ['switchRelays', 'updateKey', 'editNote', 'favorite', 'unfavorite', 'changeOrigin', 'disable', 'enable', 'delete', 'diagnostics'] as const;
  const options = actions.map(key => t[key]);
  const choice = await ctx.ui.select([origin, ...lines.map(describe)].join('\n'), options);
  if (!choice) return;
  const action = actions[options.indexOf(choice)];
  if (action === 'diagnostics') {
    if (!menu) { await diagnostics(ctx,siteConfig(config,lines)); return; }
    return screen(menu,t.diagnostics,async d => {
      const current = lines.flatMap(line => {
        const relay = d.config.providers[line.provider]?.relays.find(r => r.id === line.relay.id);
        return relay && new URL(relay.baseUrl).origin === origin ? [{...line,relay}] : [];
      });
      if (current.length) await diagnose(d,undefined,undefined,siteConfig(d.config,current));
    });
  }

  const candidates = lines.filter(({ relay }) => {
    switch (action) {
      case 'disable': return !relay.disabled;
      case 'enable': return relay.disabled;
      case 'favorite': return !relay.favorite;
      case 'unfavorite': return relay.favorite;
      default: return true;
    }
  });
  if (!candidates.length) {
    ctx.ui.notify(t.noEligible, 'info');
    return;
  }
  const selected = action === 'switchRelays' ? await switchLines(ctx, lines) : await multi(ctx, t[action], candidates, describe);
  if (!selected.length) return;

  const details = [origin, ...selected.map(describe)];
  let update: (line: Line) => void;
  switch (action) {
    case 'switchRelays': {
      update = ({ provider, relay }) => {
        selectRelay(config.providers[provider], relay, active.get(provider), now);
      };
      details.push(t.switchWarning);
      break;
    }
    case 'updateKey': {
      const key = (await secretInput(ctx,t.newKey))?.trim();
      if (!key) return;
      if (/^[!$]|[\x00-\x1f\x7f-\x9f]/.test(key)) {
        ctx.ui.notify(t.invalidKey, 'error');
        return;
      }
      if (selected.every(line => line.relay.apiKey === key)) return;
      details.push(t.replaceKeys);
      update = ({ relay }) => { relay.apiKey = key; };
      break;
    }
    case 'changeOrigin': {
      const target = await newOrigin(ctx, origin);
      if (!target) return;
      details.push(fmt(t.trustOrigin, target));
      update = ({ relay, path }) => { relay.baseUrl = target + path; };
      break;
    }
    case 'editNote': {
      const note = (await ctx.ui.input(t.newNote))?.trim();
      if (note === undefined || selected.every(line => (line.relay.note ?? '') === note)) return;
      details.push(note ? fmt(t.setNote, note) : t.clearNotes);
      update = ({ relay }) => {
        if (note) relay.note = note;
        else delete relay.note;
      };
      break;
    }
    case 'favorite':
    case 'unfavorite':
      update = ({ relay }) => { relay.favorite = action === 'favorite'; };
      break;
    case 'enable':
      update = ({ relay }) => { relay.disabled = false; };
      break;
    case 'disable':
    case 'delete':
      if (selected.some(line => line.current)) details.push(t.clearSelections);
      if (selected.some(line => line.active)) details.push(t.clearOverrides);
      update = ({ provider, relay }) => {
        const profiles = config.providers[provider];
        forgetRelay(profiles, relay.id);
        if (action === 'disable') relay.disabled = true;
        else {
          profiles.relays = profiles.relays.filter(item => item !== relay);
          if (!profiles.relays.length && !profiles.defaults && !profiles.models && !profiles.modelOverrides && !profiles.imageModelOverrides && !profiles.classifierModelOverrides) delete config.providers[provider];
        }
      };
      break;
    default: return;
  }
  if ((action === 'changeOrigin' || action === 'updateKey') && selected.some(line => line.active)) {
    details.push(t.sessionWarning);
  }
  if (!(await ctx.ui.confirm(fmt(t.confirmAction, t[action]), details.join('\n')))) return;
  const now = Date.now();
  selected.forEach(update);
  await commit(config, action === 'delete' ? 'delete' : action === 'switchRelays' ? 'change' : 'edit');
  if (menu && action === 'switchRelays') close(menu);
  ctx.ui.notify(fmt(t.completed, t[action], relayCount(selected.length)), 'info');
}
