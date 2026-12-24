import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import { fmt, language } from '../i18n/index.ts';
import { menuText as t } from '../i18n/menu.ts';
import { Cancelled } from '../core/runtime.ts';
import type { RelayConfig } from '../core/types.ts';
import type { Menu } from './profiles.ts';
import { pick, type HomeActions } from './picker.ts';

type Cursor = { index: number; query: string; selected?: string };
export type Navigation = {
  ctx: ExtensionContext;
  snapshot: RelayConfig;
  closed: boolean;
  path: (string | (() => string))[];
};

export function close(m: Menu) {
  if (m.nav) m.nav.closed = true;
}

/** Each pass shows one page and handles one action. Cancelling the page's
 * first selector pops it; cancelling a subsequent dialog just drops its draft.
 * Nested screens always derive their UI from the original Pi context. */
export async function screen(parent: Menu, name: string | (() => string), render: (draft: Menu) => Promise<void>) {
  const nav = parent.nav;
  if (!nav) return render(parent);
  const { ctx } = nav;
  const cursors = new Map<string, Cursor>();
  let locale = language();
  const back = nav.path.length > 0;
  nav.path.push(name);
  try {
    while (!nav.closed) {
      if (locale !== language()) {
        locale = language();
        cursors.clear(); // Filters and selected actions may be in the previous language.
      }
      let entered = false;
      let first = true;
      const home: HomeActions = {lines:0};
      const ui = Object.create(ctx.ui) as ExtensionContext['ui'];
      ui.select = async (title, options, opts) => {
        const page = first;
        first = false;
        const key = page ? '' : title;
        const state = cursors.get(key) ?? { index: 0, query: '' };
        cursors.set(key, state);
        const trail = ['Relay', ...nav.path.map(p => typeof p === 'function' ? p() : p).filter(Boolean)].join(' › ');
        const heading = `${trail}  ·  ${title}`;
        let answer: string | undefined;
        if (ctx.mode === 'tui') {
          if (page && home.ids && state.selected) {
            const position = home.ids.indexOf(state.selected);
            if (position >= 0) state.index = position;
          }
          answer = await pick(ctx, heading, options, state, back || !page, page && (home.lines || home.sections) ? home : undefined);
          if (page) state.selected = home.ids?.[state.index];
        } else {
          const exit = t.previous;
          const rows = (back || !page) && !options.includes(exit) ? [...options,exit] : options;
          answer = await ctx.ui.select(heading,rows,opts);
          if (answer !== undefined && !options.includes(answer)) answer = undefined;
        }
        if (page) entered = answer !== undefined;
        return answer;
      };
      const context = Object.create(ctx, {ui:{value:ui}}) as ExtensionContext;
      try {
        await render({...parent, home, ctx:context, config:structuredClone(nav.snapshot)});
      } catch (error) {
        if (!(error instanceof Cancelled)) {
          if (!entered || !ctx.hasUI) throw error;
          ctx.ui.notify(fmt(t.failed, (error as Error).message), 'error');
        }
      }
      if (!entered) break;
    }
  } finally {
    nav.path.pop();
  }
}
