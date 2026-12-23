import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import { fmt } from '../i18n/index.ts';
import { menuText as t } from '../i18n/menu.ts';
import { profileText } from '../i18n/profiles.ts';
import { transferText } from '../i18n/transfer.ts';
import {
  fuzzyMatch, getSelectPageIndex, Input, Key, matchesKey, replaceControlCharacters,
  truncateToWidth, visibleWidth, wrapTextWithAnsi,
} from '@earendil-works/pi-tui';

export type HomeActions = { lines: number; manage?: boolean; ids?: string[] };
export async function pick(
  ctx: ExtensionContext, title: string, options: string[],
  state: { index: number; query: string }, back: boolean,
  home?: HomeActions,
): Promise<string | undefined> {
  const labels = options.map(replaceControlCharacters);
  const exit = t.previous;
  const destructive = new Set([profileText.deleteRelay, profileText.disableRelay, transferText.delete, transferText.disable]);
  if (back && !options.includes(exit)) labels.push(exit);
  const [heading, ...details] = title.split(/\r?\n/).map(replaceControlCharacters);

  return ctx.ui.custom<string | undefined>((tui, theme, keys, done) => {
    const input = new Input({
      prompt: '/ ', placeholder: t.filter, placeholderStyle: text => theme.fg('dim', text),
    });
    input.setValue(state.query);
    let results: number[] = [];
    let cursor = 0, pageSize = 9, detailPage = 0, detailPages = 1;

    function select(position: number) {
      cursor = position;
      detailPage = 0;
      // Keep the caller's index in the original list, never in the filtered view.
      const index = results[cursor];
      if (index < options.length) state.index = index;
    }

    function filter() {
      state.query = replaceControlCharacters(input.getValue());
      if (state.query !== input.getValue()) input.setValue(state.query);
      const query = state.query.replace(/\s/g, '');
      results = labels.flatMap((label, i) => !query || fuzzyMatch(query, label).matches ? [i] : []);
      select(Math.max(0, results.indexOf(state.index)));
    }
    filter();

    return {
      get focused() { return input.focused; },
      set focused(value: boolean) { input.focused = value; },
      invalidate() { input.invalidate(); },
      handleInput(data: string) {
        const count = results.length;
        const page = getSelectPageIndex(keys, data, cursor, count, pageSize);
        if (keys.matches(data, 'tui.select.cancel')) {
          if (!state.query) return done(undefined);
          input.setValue('');
          filter();
        } else if (keys.matches(data, 'tui.select.confirm')) {
          // Only original options have a value; the appended back row cancels.
          if (count) done(options[results[cursor]]);
          return;
        } else if (keys.matches(data, 'tui.select.up')) {
          if (count) select((cursor + count - 1) % count);
        } else if (keys.matches(data, 'tui.select.down')) {
          if (count) select((cursor + 1) % count);
        } else if (page !== undefined) select(page);
        else if (matchesKey(data, Key.home)) select(0);
        else if (matchesKey(data, Key.end)) select(Math.max(0, count - 1));
        else if (matchesKey(data, Key.tab)) {
          if (detailPages > 1) detailPage = (detailPage + 1) % detailPages;
          else if (home && count) {
            const tools = results.findIndex(i => i >= home.lines && i < options.length);
            if (tools > 0) select(cursor < tools ? tools : 0);
          }
        } else if (home && !state.query && results[cursor] < home.lines && matchesKey(data, Key.right)) {
          home.manage = true;
          return done(options[results[cursor]]);
        }
        else {
          input.handleInput(data);
          if (input.getValue() !== state.query) filter();
        }
        tui.requestRender();
      },
      render(width: number) {
        if (width < 1) return [];
        const rows = Math.max(4, (tui.terminal.rows || 24) - 5);
        const count = results.length;
        const selected = labels[results[cursor]];
        const info = wrapTextWithAnsi(heading, width).map(line => theme.fg('accent', line));
        for (const detail of details) {
          info.push(...wrapTextWithAnsi(detail, width).map(line => theme.fg('muted', line)));
        }
        // Expand the selected row in place. If even that won't fit, page the full
        // label with the prompt, keeping a compact selection visible below it.
        const infoHeight = Math.max(1, rows - 2 - Math.min(3, count || 1));
        const labelWidth = Math.max(1, width - 2);
        let expanded = selected ? wrapTextWithAnsi(selected, labelWidth) : [''];
        if (expanded.length > 1 && info.length + expanded.length - 1 > infoHeight) {
          info.push(...wrapTextWithAnsi(selected, width).map(line => theme.fg('text', line)));
          expanded = [truncateToWidth(selected, labelWidth, '…')];
        }
        detailPages = Math.max(1, Math.ceil(info.length / infoHeight));
        detailPage = Math.min(detailPage, detailPages - 1);
        const lines = info.slice(detailPage * infoHeight, (detailPage + 1) * infoHeight);

        const position = `${count ? cursor + 1 : 0}/${count}`;
        const counter = state.query && width >= 24 ? `${position} · ${fmt(t.total, labels.length)}` : position;
        const suffix = visibleWidth(counter) + 1;
        lines.push(width >= suffix + 5
          ? input.render(width - suffix)[0] + theme.fg('muted', ` ${counter}`)
          : input.render(width)[0]);

        const available = rows - lines.length - expanded.length;
        const divider = home && available >= 5 && width >= 22;
        pageSize = Math.max(1, Math.min(9, available - Number(!!divider)));
        const start = Math.max(0, Math.min(cursor - Math.floor(pageSize / 2), count - pageSize));
        if (!count) lines.push(theme.fg('muted', '  ' + t.empty));
        for (const index of results.slice(start, start + pageSize)) {
          if (divider && index === home.lines) {
            const prefix = `  ── ${t.divider} `;
            lines.push(theme.fg('dim',prefix + '─'.repeat(Math.max(0,width - visibleWidth(prefix)))));
          }
          if (index === results[cursor]) {
            expanded.forEach((line, i) => lines.push(theme.fg('accent', (i ? '  ' : '› ') + line)));
          } else {
            const label = truncateToWidth(labels[index], labelWidth, '…');
            const color = index === options.length ? 'muted' :
              home && index < home.lines && /^\d+\. ✓/.test(label) ? 'success' :
              destructive.has(labels[index]) ? 'warning' : undefined;
            lines.push('  ' + (color ? theme.fg(color,label) : label));
          }
        }

        const escape = state.query ? t.clear : back ? t.back : t.exit;
        const more = detailPages > 1 ? `Tab ${t.details} ${detailPage + 1}/${detailPages}  ` : '';
        const onLine = home && results[cursor] < home.lines;
        const hints = [`Enter ${onLine?t.switch:t.confirm}  Esc ${escape}`];
        if (onLine && !state.query) hints.push(t.right);
        if (home?.lines && !state.query && detailPages === 1) hints.push(onLine?t.tools:t.relays);
        hints.push(t.move, t.page, t.ends);
        let footer = more;
        for (const hint of hints) {
          if (visibleWidth(footer + hint) > width && footer) break;
          footer += hint + '  ';
        }
        lines.push(theme.fg('dim', footer.trimEnd()));
        return lines.map(line => truncateToWidth(line, width, '…'));
      },
    };
  }, { blocked: { kind: 'question', message: heading } });
}
