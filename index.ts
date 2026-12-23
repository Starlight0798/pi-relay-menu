import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { fmt, setLanguage } from './src/i18n/index.ts';
import { menuText as t } from './src/i18n/menu.ts';
import { Cancelled, initialize, makeCommit } from './src/core/runtime.ts';
import { loadConfig } from './src/core/storage.ts';
import { menu } from './src/ui/menu.ts';

export default async function relayMenu(pi: ExtensionAPI) {
  setLanguage();
  const runtime = await initialize(pi);
  let busy = false;
  async function open(args: string, ctx: ExtensionContext) {
    if (busy || !ctx.isIdle()) return ctx.ui.notify(t.busy, 'warning');
    busy = true;
    try {
      let base = await loadConfig(setLanguage);
      await menu({ctx, config:base, active:runtime.active, previous:runtime.previous,
        commit: (next, reason) => makeCommit(runtime, ctx, base, saved => {
          base = saved;
          setLanguage(saved.settings?.language);
        })(next, reason),
        snapshot: () => base,
      }, args.trim());
    } catch (error) {
      if (!(error instanceof Cancelled)) ctx.ui.notify(fmt(t.failure, (error as Error).message), 'error');
    } finally {
      busy = false;
    }
  }
  pi.registerCommand('relay', {
    description: t.description,
    handler: open,
  });
  pi.registerShortcut('ctrl+shift+r', {
    description: t.shortcut,
    handler: ctx => open('', ctx),
  });
}
