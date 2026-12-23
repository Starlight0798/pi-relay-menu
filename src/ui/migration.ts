import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import { InvalidModelsFile, planMigration } from '../core/migration.ts';
import { registration, withBaseline } from '../core/registration.ts';
import { resolveRelay } from '../core/provider.ts';
import { Cancelled, hasHigherPriorityAuth } from '../core/runtime.ts';
import { agentDir } from '../core/storage.ts';
import type { Commit, RelayConfig } from '../core/types.ts';
import { fmt } from '../i18n/index.ts';
import { migrationText as t } from '../i18n/migration.ts';
import { nativeText } from '../i18n/native.ts';

function label(provider: string, index: number) {
  return /^[\p{L}\p{N}_.-]{1,80}$/u.test(provider) ? provider : fmt(t.hidden, index + 1);
}

export async function migrate(ctx: ExtensionContext, config: RelayConfig, commit: Commit): Promise<void> {
  let text: string;
  try { text = await readFile(join(agentDir(), 'models.json'), 'utf8'); }
  catch (error) {
    ctx.ui.notify((error as NodeJS.ErrnoException).code === 'ENOENT' ? t.missing : t.read, 'error');
    return;
  }
  let plan: ReturnType<typeof planMigration>;
  try {
    plan = await withBaseline(registry => planMigration(config, text, {
      baseline: provider => [
        ...registry.getModelsOfType('chat', provider), ...registry.getModelsOfType('image', provider),
        ...registry.getModelsOfType('classifier', provider),
      ].filter(m => m.api !== 'pi-virtual'),
      verify(provider, group) {
        const relay = resolveRelay(group, group.relays[0]);
        const entry = registration(registry, provider, group, relay);
        // The disposable registry has no models.json or stored credentials. Exercise
        // Pi's registration path, not only Relay's model composition, before activation.
        registry.registerProvider(provider, entry);
        for (const model of entry.models ?? []) {
          const actual = registry.findOfType(model.type ?? 'chat', provider, model.id);
          if (!actual || actual.api !== model.api || actual.baseUrl !== relay.baseUrl) throw new Error(t.unverified);
        }
      },
      higherAuth: provider => hasHigherPriorityAuth(ctx, provider),
      registered: provider => !!(ctx.modelRegistry.getRegisteredProviderConfig?.(provider) ||
        ctx.modelRegistry.getRegisteredNativeProvider?.(provider)),
    }));
  } catch (error) {
    ctx.ui.notify(error instanceof InvalidModelsFile ? t.parse : nativeText.baseline, 'error');
    return;
  }
  const { next, added, skipped } = plan;
  const reasons = skipped.map(({ provider, reason }, i) => fmt(t.skip, label(provider, i), t[reason]));
  if (!added.length) {
    ctx.ui.notify([fmt(t.none, skipped.length), ...reasons].join('\n'), 'info');
    return;
  }
  const preview = [fmt(t.summary, added.length, skipped.length)];
  let http = false;
  for (const [i, provider] of added.entries()) {
    const group = next.providers[provider];
    const url = new URL(group.relays[0].baseUrl);
    if (url.protocol === 'http:') http = true;
    const count = [group.modelOverrides, group.imageModelOverrides, group.classifierModelOverrides]
      .reduce((n, map) => n + Object.keys(map ?? {}).length, 0);
    preview.push(fmt(t.add, label(provider, i), url.origin, group.models?.length ?? 0, count));
  }
  preview.push(...reasons, t.confirm);
  if (http) preview.push(t.http);
  if (!await ctx.ui.confirm(t.title, preview.join('\n'))) return;
  try { await commit(next, 'migration'); }
  catch (error) {
    if (!(error instanceof Cancelled)) ctx.ui.notify(t.failed, 'error');
    return;
  }
  ctx.ui.notify([fmt(t.done, added.length, skipped.length), ...added.map(label), ...reasons, t.after].join('\n'), 'info');
}
