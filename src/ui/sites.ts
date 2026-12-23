import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import type { Relay, RelayConfig, Commit } from '../core/types.ts';
import { diagnostics } from '../diagnostics/index.ts';
import type { Menu } from './profiles.ts';
import { close, screen } from './navigation.ts';

type Line = { provider: string; relay: Relay; path: string; current: boolean; active: boolean };

function describe({ provider, relay, path, current, active }: Line): string {
  const flags = [active && '会话生效', current && '已选', relay.disabled && '已停用', relay.favorite && '★'];
  return [provider, path, relay.name, `(${relay.id})`, ...flags, relay.note].filter(Boolean).join(' ');
}

// Pi's native select returns the label, so number even identically named choices.
async function multi<T>(ctx: ExtensionContext, title: string, items: T[], label: (item: T) => string): Promise<T[]> {
  const selected = new Set<T>();
  while (true) {
    const rows = items.map((item, i) => `${selected.has(item) ? '[✓]' : '[ ]'} ${i + 1}. ${label(item)}`);
    const all = selected.size === items.length ? '清空选择' : '全选';
    const done = `确认选择（${selected.size}）`;
    const choice = await ctx.ui.select(`${title}（多选，Esc 取消）`, [...rows, all, done]);
    if (!choice) return [];
    if (choice === done) return items.filter(item => selected.has(item));
    if (choice === all) {
      if (selected.size === items.length) selected.clear();
      else for (const item of items) selected.add(item);
    } else {
      const item = items[rows.indexOf(choice)];
      if (!selected.delete(item)) selected.add(item);
    }
  }
}

function byProvider(lines: Line[]): Map<string, Line[]> {
  const groups = new Map<string, Line[]>();
  for (const line of lines) {
    const group = groups.get(line.provider) ?? [];
    group.push(line);
    groups.set(line.provider, group);
  }
  return groups;
}

async function switchLines(ctx: ExtensionContext, lines: Line[]): Promise<Line[]> {
  const groups = byProvider(lines.filter(line => !line.relay.disabled));
  if (!groups.size) {
    ctx.ui.notify('本站没有可切换的线路', 'warning');
    return [];
  }
  const providers = await multi(ctx, '批量切换 Provider', [...groups.keys()], p => p);
  const result: Line[] = [];
  for (const provider of providers) {
    const variants = groups.get(provider)!;
    if (variants.length === 1) {
      result.push(variants[0]);
      continue;
    }
    const labels = variants.map((line, i) => `${i + 1}. ${describe(line)}`);
    const choice = await ctx.ui.select(`选择 ${provider} 的线路`, labels);
    if (!choice) return [];
    result.push(variants[labels.indexOf(choice)]);
  }
  return result;
}

function siteConfig(config: RelayConfig, lines: Line[]): RelayConfig {
  const providers = Object.fromEntries([...byProvider(lines)].map(([provider, group]) => {
    const current = group.find(line => line.current)?.relay.id;
    const { current: _saved, ...rest } = config.providers[provider];
    return [provider, { ...rest, relays: group.map(line => line.relay), ...(current && { current }) }];
  }));
  return { ...config, providers };
}

async function newOrigin(ctx: ExtensionContext, origin: string): Promise<string | undefined> {
  const input = (await ctx.ui.input('新站点地址（仅协议、域名和可选端口，保留线路路径）', origin))?.trim();
  if (!input) return;
  if (!/^https?:\/\/[^/\\\s@?#]+\/?$/i.test(input) || !URL.canParse(input)) {
    ctx.ui.notify('请输入不含凭据、路径、查询参数或片段的 HTTP(S) 站点地址', 'error');
    return;
  }
  const target = new URL(input).origin;
  if (target !== origin) return target;
}

export async function sites(ctx: ExtensionContext, config: RelayConfig, active: Map<string, Relay>, commit: Commit, menu?: Menu, selectedOrigin?: string): Promise<void> {
  const groups = new Map<string, Line[]>();
  for (const [provider, profiles] of Object.entries(config.providers)) {
    for (const relay of profiles.relays) {
      const { origin, pathname } = new URL(relay.baseUrl);
      const lines = groups.get(origin) ?? [];
      lines.push({ provider, relay, path: pathname, current: profiles.current === relay.id, active: active.get(provider)?.id === relay.id });
      groups.set(origin, lines);
    }
  }
  if (!groups.size) {
    ctx.ui.notify('尚未配置中转站', 'warning');
    return;
  }
  const entries = [...groups];
  const labels = entries.map(([origin, lines]) =>
    `${origin} · ${lines.length} 条线路 · ${[...byProvider(lines).keys()].join('、')}${lines.some(l => l.active) ? '（会话生效）' : ''}`);
  if (selectedOrigin && !groups.has(selectedOrigin)) return;
  const site = selectedOrigin ? labels[entries.findIndex(([o]) => o === selectedOrigin)] :
    await ctx.ui.select('选择要批量操作的站点 · 按协议、域名和端口分组', labels);
  if (!site) return;
  const [origin, lines] = entries[labels.indexOf(site)];
  if (menu && !selectedOrigin) {
    return screen(menu,'站点操作', d => sites(d.ctx,d.config,d.active,d.commit,d,origin));
  }
  const actions = ['批量切换', '批量更新 API Key', '编辑备注', '添加收藏', '取消收藏', '修改站点地址', '停用', '启用', '删除', '站点诊断'];
  const action = await ctx.ui.select([origin, ...lines.map(describe)].join('\n'), actions);
  if (!action) return;
  if (action === '站点诊断') {
    if (!menu) return diagnostics(ctx,siteConfig(config,lines));
    return screen(menu,'站点诊断',d => diagnostics(d.ctx,siteConfig(config,lines)));
  }

  const candidates = lines.filter(({ relay }) => {
    switch (action) {
      case '停用': return !relay.disabled;
      case '启用': return relay.disabled;
      case '添加收藏': return !relay.favorite;
      case '取消收藏': return relay.favorite;
      default: return true;
    }
  });
  if (!candidates.length) {
    ctx.ui.notify('本站没有符合条件的线路', 'info');
    return;
  }
  const selected = action === '批量切换' ? await switchLines(ctx, lines) : await multi(ctx, action, candidates, describe);
  if (!selected.length) return;

  const details = [origin, ...selected.map(describe)];
  let update: (line: Line) => void;
  switch (action) {
    case '批量切换': {
      update = ({ provider, relay }) => {
        config.providers[provider].current = relay.id;
        relay.lastUsed = now;
      };
      details.push('将切换以上 Provider 的会话线路和已保存选择。');
      break;
    }
    case '批量更新 API Key': {
      const key = (await ctx.ui.input('新 API Key（明文保存，不以 ! 或 $ 开头）'))?.trim();
      if (!key) return;
      if (/^[!$]|[\x00-\x1f\x7f-\x9f]/.test(key)) {
        ctx.ui.notify('API Key 不能以 ! 或 $ 开头或包含控制字符', 'error');
        return;
      }
      if (selected.every(line => line.relay.apiKey === key)) return;
      details.push('各线路原密钥可能不同，均将替换为同一个新密钥。');
      update = ({ relay }) => { relay.apiKey = key; };
      break;
    }
    case '修改站点地址': {
      const target = await newOrigin(ctx, origin);
      if (!target) return;
      details.push(`保留路径。使用这些线路时，各自的原 API Key 和请求头将发送至 ${target}。确认信任此目的地？`);
      update = ({ relay, path }) => { relay.baseUrl = target + path; };
      break;
    }
    case '编辑备注': {
      const note = (await ctx.ui.input('新备注（留空清除）'))?.trim();
      if (note === undefined || selected.every(line => (line.relay.note ?? '') === note)) return;
      details.push(note ? `统一备注：${note}` : '将清除备注。');
      update = ({ relay }) => {
        if (note) relay.note = note;
        else delete relay.note;
      };
      break;
    }
    case '添加收藏':
    case '取消收藏':
      update = ({ relay }) => { relay.favorite = action === '添加收藏'; };
      break;
    case '启用':
      update = ({ relay }) => { relay.disabled = false; };
      break;
    case '停用':
    case '删除':
      if (selected.some(line => line.current)) details.push('将清除对应的已保存选择，不自动改选其他线路。');
      if (selected.some(line => line.active)) details.push('将取消对应的会话覆盖，恢复 Provider 原有配置。');
      update = ({ provider, relay, current }) => {
        const profiles = config.providers[provider];
        if (current) delete profiles.current;
        if (action === '停用') relay.disabled = true;
        else {
          profiles.relays = profiles.relays.filter(item => item !== relay);
          if (!profiles.relays.length && !profiles.defaults && !profiles.models) delete config.providers[provider];
        }
      };
      break;
    default: return;
  }
  if ((action === '修改站点地址' || action === '批量更新 API Key') && selected.some(line => line.active)) {
    details.push('修改将影响当前会话的请求。');
  }
  if (!(await ctx.ui.confirm(`确认${action}？`, details.join('\n')))) return;
  const now = Date.now();
  selected.forEach(update);
  await commit(config, action === '删除' ? 'delete' : action === '批量切换' ? 'change' : 'edit');
  if (menu && action === '批量切换') close(menu);
  ctx.ui.notify(`已完成：${action}（${selected.length} 条线路）`, 'info');
}
