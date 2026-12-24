import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import { Input, truncateToWidth, wrapTextWithAnsi } from '@earendil-works/pi-tui';
import { profileText as t } from '../i18n/profiles.ts';

export async function secretInput(ctx: ExtensionContext, title: string): Promise<string | undefined> {
  if (ctx.mode !== 'tui') return ctx.ui.input(`${t.visibleInput}\n${title}`);
  return ctx.ui.custom<string | undefined>((tui, theme, _keys, done) => {
    // Use Pi's editor for paste, undo and keybindings, but never render its buffer.
    const input = new Input();
    input.onSubmit = value => done(value);
    input.onEscape = () => done(undefined);
    return {
      invalidate() {},
      handleInput(data: string) {
        input.handleInput(data);
        tui.requestRender();
      },
      render(width: number) {
        if (width < 1) return [];
        const mask = '•'.repeat(Math.min(input.getValue().length, width));
        return [
          ...wrapTextWithAnsi(title, width).map(line => theme.fg('accent', line)),
          truncateToWidth(`> ${mask}`, width, '…'),
          theme.fg('dim', truncateToWidth(t.maskedInput, width, '…')),
        ];
      },
    };
  }, { blocked: { kind: 'auth', message: title } });
}
