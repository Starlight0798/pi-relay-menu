import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import type { Relay, RelayConfig, Commit } from '../core/types.ts';
import { agentDir, createBackup, listBackups, readBackup } from '../core/storage.ts';
import { checkUrl } from '../core/validation.ts';
import { planImport, restoreConfig, subset, writeExport } from '../core/transfer.ts';
import { fmt, language } from '../i18n/index.ts';
import { transferText as t } from '../i18n/transfer.ts';

async function registryUrl(ctx: ExtensionContext, provider: string) {
  const models = ctx.modelRegistry.getModelsOfType('chat', provider).filter(m => m.api !== 'pi-virtual');
  const urls = new Set(models.map(m => m.baseUrl));
  const [url] = urls;
  let origin: string;
  try {
    if (urls.size !== 1) throw new Error();
    const address = checkUrl(url);
    if (address.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(address.hostname)) throw new Error();
    origin = address.origin;
  } catch {
    ctx.ui.notify(fmt(t.noSafeUrl, provider), 'warning');
    return;
  }
  if (await ctx.ui.confirm(fmt(t.missingUrl, provider), fmt(t.trustUrl, origin))) return url;
}

async function preview(ctx: ExtensionContext, config: RelayConfig, text: string) {
  const { next, counts, conflicts, providerConflicts, newProfiles, customModels, unsupported } =
    await planImport(config, text, provider => registryUrl(ctx, provider));
  if (conflicts.length) {
    const actions = [t.skipConflicts, t.resolveConflicts];
    const action = await ctx.ui.select(fmt(t.conflicts, conflicts.length), actions);
    if (!action) return;
    if (action === actions[1]) {
      for (const {provider,relay} of conflicts) {
        const group = next.providers[provider];
        const name = (await ctx.ui.input(fmt(t.saveAs, provider, relay.name, new URL(relay.baseUrl).origin)))?.trim();
        if (!name) continue;
        if (group.relays.some(r=>r.name === name)) {
          ctx.ui.notify(t.nameConflict, 'warning');
          continue;
        }
        group.relays.push({...relay, id:randomUUID(), name});
        counts.conflicts--;
        counts.added++;
      }
    }
  }
  const sites = (c:RelayConfig) => new Set(Object.values(c.providers).flatMap(g=>g.relays.map(r=>new URL(r.baseUrl).origin)));
  const inheritsHeaders = Object.entries(next.providers).some(([provider, group]) =>
    group.defaults?.headers && group.relays.length > (config.providers[provider]?.relays.length ?? 0));
  const summary = [
    fmt(t.summary, sites(next).size-sites(config).size, counts.added, counts.duplicates, counts.conflicts, counts.skipped),
    providerConflicts.length > 0 && fmt(t.providerConflicts, providerConflicts.join(t.separator)),
    newProfiles > 0 && fmt(t.newProfiles, newProfiles),
    t.importPolicy,
    inheritsHeaders && t.inheritsHeaders,
    customModels && t.customModels,
    unsupported && t.unsupported,
  ].filter(Boolean).join('\n');
  if (!counts.added && !newProfiles) {
    ctx.ui.notify(summary, 'warning');
    return;
  }
  if (await ctx.ui.confirm(t.preview, `${summary}\n${t.confirmImport}`)) return next;
}

async function chooseSubset(ctx: ExtensionContext, config: RelayConfig) {
  const rows = Object.entries(config.providers).flatMap(([provider, group]) => group.relays.map(relay => ({ provider, relay })));
  if (!rows.length) {
    ctx.ui.notify(t.noRelays, 'info');
    return;
  }
  const selected = new Set<Relay>();
  const privacy = [t.full, t.masked];
  while (true) {
    const options = rows.map(({ provider, relay }, i) => `${selected.has(relay) ? '[✓]' : '[ ]'} ${i + 1}. ${provider} · ${relay.name} (${relay.id})`);
    const done = fmt(t.exportSelected, selected.size);
    const choice = await ctx.ui.select(fmt(t.multiSelect, t.selectRelays), selected.size ? [...options, done] : options);
    if (!choice) return;
    if (choice === done) {
      const mode = await ctx.ui.select(t.exportMode, privacy);
      if (!mode) continue;
      return {output:subset(config, selected),redacted:mode===privacy[1]};
    }
    const { relay } = rows[options.indexOf(choice)];
    if (!selected.delete(relay)) selected.add(relay);
  }
}

export async function transfer(ctx: ExtensionContext, config: RelayConfig, commit: Commit, shortcut?: 'models' | 'importFile'): Promise<void> {
  const actions = ['importFile', 'paste', 'full', 'partial', 'masked'] as const;
  let action: typeof actions[number] | 'models' | undefined = shortcut;
  if (!action) {
    const options = actions.map(key => t[key]);
    const choice = await ctx.ui.select(t.transfer, options);
    if (!choice) return;
    action = actions[options.indexOf(choice)];
  }
  if (action === 'models' || action === 'importFile' || action === 'paste') {
    let next: RelayConfig | undefined;
    try {
      let text: string;
      if (action === 'models') {
        text = await readFile(resolve(agentDir(), 'models.json'), 'utf8');
      } else if (action === 'importFile') {
        const path = (await ctx.ui.input(t.importPath))?.trim();
        if (!path) return;
        text = await readFile(resolve(ctx.cwd, path), 'utf8');
      } else {
        const input = await ctx.ui.editor(t.editor);
        if (!input?.trim()) return;
        text = input;
      }
      next = await preview(ctx, config, text);
    } catch {
      ctx.ui.notify(t.importFailed, 'error');
      return;
    }
    if (next) {
      await commit(next, 'import');
      ctx.ui.notify(t.imported, 'info');
    }
    return;
  }

  const selection = action === 'partial' ? await chooseSubset(ctx, config) : { output: config, redacted: action === 'masked' };
  if (!selection) return;
  const {output,redacted} = selection;
  const path = (await ctx.ui.input(t.exportPath, 'relays.json'))?.trim();
  if (!path || !await ctx.ui.confirm(t[action], redacted ? t.redactedWarning : t.plaintext)) return;
  try {
    await writeExport(resolve(ctx.cwd, path), output, redacted);
    ctx.ui.notify(t.exported, 'info');
  } catch (error) {
    ctx.ui.notify((error as NodeJS.ErrnoException).code === 'EEXIST' ? t.exists : t.exportFailed, 'error');
  }
}

export async function backups(ctx: ExtensionContext, config: RelayConfig, commit: Commit): Promise<void> {
  let next: RelayConfig;
  try {
    const files = await listBackups();
    const create = t.createBackup;
    const labels = files.map(file => `${new Date(Number(file.split('-')[0])).toLocaleString(language())} · ${file}`);
    const choice = await ctx.ui.select(fmt(t.backups, files.length), [create, ...labels]);
    if (!choice) return;
    if (choice === create) {
      if (await ctx.ui.confirm(create, t.plaintext)) {
        const filename = await createBackup(config, 'manual');
        ctx.ui.notify(fmt(t.created, filename), 'info');
      }
      return;
    }
    next = restoreConfig(await readBackup(files[labels.indexOf(choice)]), true);
    const groups = Object.values(next.providers);
    const total = groups.reduce((sum, g) => sum + g.relays.length, 0);
    if (!await ctx.ui.confirm(t.confirmRestore, `${choice}\n${fmt(t.restoreWarning, groups.length, total, t.plaintext)}`)) return;
  } catch {
    ctx.ui.notify(t.backupFailed, 'error');
    return;
  }
  await commit(next, 'restore');
  ctx.ui.notify(t.restored, 'info');
}
