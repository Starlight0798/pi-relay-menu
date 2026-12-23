import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { Cancelled, initialize, makeCommit } from './src/core/runtime.ts';
import { loadConfig } from './src/core/storage.ts';
import { menu } from './src/ui/menu.ts';

export default async function relayMenu(pi: ExtensionAPI) {
  const runtime = await initialize(pi);
  let busy = false;
  async function open(args: string, ctx: ExtensionContext) {
    if (busy || !ctx.isIdle()) return ctx.ui.notify('请等当前操作结束后再管理中转站', 'warning');
    busy = true;
    try {
      let base = await loadConfig();
      await menu({ctx, config:base, active:runtime.active,
        commit: (next, reason) => makeCommit(runtime, ctx, base, saved => { base = saved; })(next, reason),
        snapshot: () => base,
      }, args.trim());
    } catch (error) {
      if (!(error instanceof Cancelled)) ctx.ui.notify(`中转站操作失败：${(error as Error).message}`, 'error');
    } finally {
      busy = false;
    }
  }
  pi.registerCommand('relay', {
    description: '切换中转站 · 管理线路、模型映射、高级配置、诊断与备份',
    handler: open,
  });
  pi.registerShortcut('ctrl+shift+r', {
    description: '打开中转站菜单',
    handler: ctx => open('', ctx),
  });
}
