import { languageLabel, menuText } from '../i18n/menu.ts';
import { welcomeText as t } from '../i18n/welcome.ts';
import { add } from './manage.ts';
import { screen } from './navigation.ts';
import type { Menu } from './profiles.ts';
import { transfer } from './transfer.ts';

/** Open home only if welcome returns true and save-and-switch didn't close navigation. */
export async function welcome(m: Menu, chooseLanguage: (d: Menu) => Promise<void>): Promise<boolean> {
  let saved = false;
  await screen(m, '', async d => {
    // Returning before the first selector pops just this screen.
    if (saved) return;
    const {ui} = d.ctx;
    const choice = await ui.select(t.title, [t.add, t.models, t.profiles, t.help, languageLabel]);
    if (!choice) return;
    if (choice === languageLabel) return chooseLanguage(d);
    if (choice === t.help) {
      await ui.select(`${t.help}\n${t.guide}`, [menuText.previous]);
      return;
    }

    // Cancelled drafts can already contain a relay; only count successful commits.
    const commit: Menu['commit'] = async (next, reason) => {
      await d.commit(next, reason);
      saved = true;
    };
    if (choice === t.add) return add({...d, commit});
    if (choice === t.models || choice === t.profiles) {
      await transfer(d.ctx, d.config, commit, choice === t.models ? 'models' : 'importFile');
    }
  });
  return saved;
}
