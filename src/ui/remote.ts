import { discoverModels, outcomes, prepare, type Outcome } from '../diagnostics/probes.ts';
import { nextStep } from '../diagnostics/index.ts';
import { diagnosticText as t } from '../i18n/diagnostics.ts';
import { remoteText } from '../i18n/remote.ts';
import { fmt } from '../i18n/index.ts';
import { resolveRelay } from '../core/provider.ts';
import { remoteAction } from './remote-actions.ts';
import type { Choice, Menu } from './profiles.ts';

const protocols = [
  ['openai-responses', 'OpenAI Responses'],
  ['openai-completions', 'OpenAI Chat Completions'],
  ['anthropic-messages', 'Anthropic Messages'],
  ['google-generative-ai', 'Google Generative AI'],
] as const;

function failure(outcome: Outcome) {
  return `${outcomes[outcome]}\n${fmt(t.nextSteps, nextStep(outcome))}`;
}

export async function remoteModels(m: Menu, c: Choice) {
  const {ctx, config} = m;
  let relay = resolveRelay(config.providers[c.provider], c.relay);
  if (!relay.api) {
    const labels = protocols.map(([id, label]) => `${label} (${id})`);
    const picked = await ctx.ui.select(t.remoteProtocol, labels);
    if (!picked) return;
    relay = {...relay, api: protocols[labels.indexOf(picked)]?.[0]};
  }
  const plan = prepare(relay, 'auth');
  if (plan.skip || !plan.request) return ctx.ui.notify(failure(plan.skip ?? 'url'), 'warning');
  const {url} = plan.request;
  const target = `${url.origin}${url.pathname}`;
  if (!await ctx.ui.confirm(fmt(t.remoteHost, target), `${target}\n${t.privacy}`)) return;
  if (!await ctx.ui.confirm(t.remoteCredentials, url.protocol === 'http:' ? t.httpWarning + t.privacy : t.privacy)) return;

  const result = await discoverModels(relay, config.settings?.timeoutMs);
  if (result.outcome !== 'ok') return ctx.ui.notify(failure(result.outcome), 'warning');
  if (!result.models.length) return ctx.ui.notify(t.remoteNoModels, 'warning');
  const labels = result.models.map(model => model.id);
  const selected = await ctx.ui.select(fmt(remoteText.choose,c.relay.name,labels.length),labels);
  const remote = result.models.find(model => model.id === selected);
  if (remote) await remoteAction(m,c,remote);
}
