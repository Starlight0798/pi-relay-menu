import { resolve } from 'node:path';
import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import { LiveConfigPath, planNativeExport, writeNativeExport } from '../core/native-export.ts';
import { createBackup } from '../core/storage.ts';
import type { RelayConfig } from '../core/types.ts';
import { fmt } from '../i18n/index.ts';
import { nativeExportText as t } from '../i18n/native-export.ts';
import { transferText as common } from '../i18n/transfer.ts';

async function chooseRelays(ctx: ExtensionContext, config: RelayConfig) {
  const rows = Object.entries(config.providers).flatMap(([provider, group]) => group.relays.map(relay => ({ provider, relay })));
  const selected = new Map<string, string>();
  while (true) {
    const options = rows.map(({ provider, relay }, i) => {
      const mark = selected.get(provider) === relay.id ? '[✓]' : '[ ]';
      return `${mark} ${i + 1}. ${provider} · ${relay.name}${relay.disabled ? t.disabled : ''}`;
    });
    const done = fmt(common.exportSelected, selected.size);
    const choice = await ctx.ui.select(fmt(common.multiSelect, t.choose), selected.size ? [...options, done] : options);
    if (!choice) return;
    if (choice === done) return selected;
    const { provider, relay } = rows[options.indexOf(choice)];
    if (selected.get(provider) === relay.id) selected.delete(provider);
    else if (selected.has(provider)) ctx.ui.notify(t.conflict, 'warning');
    else selected.set(provider, relay.id);
  }
}

export async function exportNative(ctx: ExtensionContext, config: RelayConfig): Promise<void> {
  if (!Object.values(config.providers).some(group => group.relays.length)) {
    ctx.ui.notify(common.noRelays, 'info');
    return;
  }
  const scope = await ctx.ui.select(t.title, [t.current, t.select]);
  if (!scope) return;
  const selected = scope === t.select ? await chooseRelays(ctx, config) : undefined;
  if (scope === t.select && !selected) return;

  try {
    const { document, warnings } = planNativeExport(config, selected);
    const providers = Object.keys(document.providers);
    if (!providers.length) {
      ctx.ui.notify(t.empty, 'warning');
      return;
    }
    const preview = [common.plaintext, fmt(t.summary, providers.length, providers.join(common.separator))];
    const entries = Object.values(document.providers);
    const definitions = entries.flatMap(p => p.models ?? []);
    const counts = ['chat', 'image', 'classifier'].map(kind => definitions.filter(m => (m.type ?? 'chat') === kind).length);
    const patches = entries.flatMap(p => [p.modelOverrides, p.imageModelOverrides, p.classifierModelOverrides]);
    preview.push(fmt(t.counts, ...counts, patches.reduce((n, map) => n + Object.keys(map ?? {}).length, 0)));
    for (const key of Object.keys(warnings) as (keyof typeof warnings)[]) {
      if (warnings[key].length) preview.push(fmt(t[key], warnings[key].join(common.separator)));
    }
    preview.push(t.snapshot);
    const path = (await ctx.ui.input(t.path, 'models.export.json'))?.trim();
    if (!path || !await ctx.ui.confirm(t.title, preview.join('\n'))) return;
    try { await createBackup(config, 'export'); }
    catch { ctx.ui.notify(common.backupFailed, 'error'); return; }
    await writeNativeExport(resolve(ctx.cwd, path), document);
    ctx.ui.notify(common.exported, 'info');
  } catch (error) {
    ctx.ui.notify(error instanceof LiveConfigPath ? t.live :
      (error as NodeJS.ErrnoException).code === 'EEXIST' ? common.exists : common.exportFailed, 'error');
  }
}
