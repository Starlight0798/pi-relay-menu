import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import type { Relay, RelayConfig, Commit } from '../core/types.ts';
import { createBackup, listBackups, readBackup } from '../core/storage.ts';
import { checkUrl } from '../core/validation.ts';
import { planImport, restoreConfig, subset, writeExport } from '../core/transfer.ts';

const plaintext = '文件将明文保存 API Key、请求头（含 Provider 默认请求头）、自定义模型等信息。请妥善保管，不要上传或分享。';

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
    ctx.ui.notify(`${provider} 缺少地址，无法确定唯一安全的聊天模型地址，已跳过。请在源文件中明确填写 baseUrl。`, 'warning');
    return;
  }
  if (await ctx.ui.confirm(`${provider} 未提供 baseUrl`,
    `Pi 当前模型地址可能已被中转站覆盖，并非官方地址。启用后密钥将发送到 ${origin}。确认信任该站点并使用此地址？拒绝将跳过此项。`)) return url;
}

async function preview(ctx: ExtensionContext, config: RelayConfig, text: string) {
  const { next, counts, conflicts, providerConflicts, newProfiles, customModels, unsupported } =
    await planImport(config, text, provider => registryUrl(ctx, provider));
  if (conflicts.length) {
    const actions = ['跳过所有冲突', '逐项处理（仅另存，不覆盖）'];
    const action = await ctx.ui.select(`发现 ${conflicts.length} 条同名或同 ID 线路`, actions);
    if (!action) return;
    if (action === actions[1]) {
      for (const {provider,relay} of conflicts) {
        const group = next.providers[provider];
        const name = (await ctx.ui.input(`${provider} / ${relay.name} · ${new URL(relay.baseUrl).origin}：另存为（留空跳过）`))?.trim();
        if (!name) continue;
        if (group.relays.some(r=>r.name === name)) {
          ctx.ui.notify('新名称仍冲突，跳过此项','warning');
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
    `新增 ${sites(next).size-sites(config).size} 个站点，新增 ${counts.added} 条，跳过重复 ${counts.duplicates} 条、冲突 ${counts.conflicts} 条、无效或未授权 ${counts.skipped} 条。`,
    providerConflicts.length > 0 && `默认配置或自定义模型与本地冲突，已整组跳过：${providerConflicts.join('、')}。`,
    newProfiles > 0 && `将为 ${newProfiles} 个新 Provider 导入默认配置或自定义模型。`,
    '不覆盖已有配置，不改变当前选择。仅支持明文密钥和请求头，不解析命令或环境变量。',
    inheritsHeaders && '启用新增线路时可能向新站点发送 Provider 默认请求头，请确认站点可信。',
    customModels && 'Pi models.json 只导入线路，不导入自定义模型及模型覆盖。缺少的模型需另行配置。',
    unsupported && '不转换 authHeader；OAuth 配置已跳过。',
  ].filter(Boolean).join('\n');
  if (!counts.added && !newProfiles) {
    ctx.ui.notify(summary, 'warning');
    return;
  }
  if (await ctx.ui.confirm('导入预览', `${summary}\n将先备份原配置，密钥以明文保存。确认导入？`)) return next;
}

async function chooseSubset(ctx: ExtensionContext, config: RelayConfig) {
  const rows = Object.entries(config.providers).flatMap(([provider, group]) => group.relays.map(relay => ({ provider, relay })));
  if (!rows.length) {
    ctx.ui.notify('暂无可导出的线路。', 'info');
    return;
  }
  const selected = new Set<Relay>();
  const privacy = ['完整导出', '脱敏导出（仅供查看）'];
  while (true) {
    const options = rows.map(({ provider, relay }, i) => `${selected.has(relay) ? '[✓]' : '[ ]'} ${i + 1}. ${provider} · ${relay.name} (${relay.id})`);
    const done = `导出已选线路（${selected.size}）`;
    const choice = await ctx.ui.select('选择线路（多选，Esc 取消）', selected.size ? [...options, done] : options);
    if (!choice) return;
    if (choice === done) {
      const mode = await ctx.ui.select('选定线路的导出方式', privacy);
      if (!mode) continue;
      return {output:subset(config, selected),redacted:mode===privacy[1]};
    }
    const { relay } = rows[options.indexOf(choice)];
    if (!selected.delete(relay)) selected.add(relay);
  }
}

export async function transfer(ctx: ExtensionContext, config: RelayConfig, commit: Commit): Promise<void> {
  const files = '从 JSON 文件导入', paste = '粘贴 Provider 片段或 JSON', full = '完整导出', partial = '选择线路导出', masked = '脱敏导出（仅供查看）';
  const action = await ctx.ui.select('导入 / 导出', [files, paste, full, partial, masked]);
  if (!action) return;
  if (action === files || action === paste) {
    let next: RelayConfig | undefined;
    try {
      let text: string;
      if (action === files) {
        const path = (await ctx.ui.input('导入文件路径（中转配置或 Pi models.json）'))?.trim();
        if (!path) return;
        text = await readFile(resolve(ctx.cwd, path), 'utf8');
      } else {
        const input = await ctx.ui.editor('粘贴 JSON 或重复的 "Provider": {...} 片段（密钥明文可见）');
        if (!input?.trim()) return;
        text = input;
      }
      next = await preview(ctx, config, text);
    } catch {
      ctx.ui.notify('导入失败：请检查文件、JSON 格式、重复字段及线路配置。仅支持明文凭据和请求头；自定义模型需设置 defaults.api 或模型 api。脱敏文件不可导入。', 'error');
      return;
    }
    if (next) {
      await commit(next, 'import');
      ctx.ui.notify('配置已导入，当前选择未改变。', 'info');
    }
    return;
  }

  const selection = action === partial ? await chooseSubset(ctx, config) : {output:config,redacted:action===masked};
  if (!selection) return;
  const {output,redacted} = selection;
  const path = (await ctx.ui.input('导出到新文件（不会覆盖已有文件）', 'relays.json'))?.trim();
  if (!path || !await ctx.ui.confirm(action, redacted
    ? '仅保留 Provider、线路名称和站点来源（协议、主机、端口），请检查名称是否含敏感信息。此文件不能用于恢复。'
    : plaintext)) return;
  try {
    await writeExport(resolve(ctx.cwd, path), output, redacted);
    ctx.ui.notify('导出成功。', 'info');
  } catch (error) {
    ctx.ui.notify((error as NodeJS.ErrnoException).code === 'EEXIST' ? '目标已存在，未覆盖。' : '导出失败，请检查配置、路径和写入权限。', 'error');
  }
}

export async function backups(ctx: ExtensionContext, config: RelayConfig, commit: Commit): Promise<void> {
  let next: RelayConfig;
  try {
    const files = await listBackups();
    const create = '手动创建备份';
    const labels = files.map(file => `${new Date(Number(file.split('-')[0])).toLocaleString('zh-CN')} · ${file}`);
    const choice = await ctx.ui.select(`备份与恢复（${files.length} 份，选择备份以恢复）`, [create, ...labels]);
    if (!choice) return;
    if (choice === create) {
      if (await ctx.ui.confirm(create, plaintext)) {
        const filename = await createBackup(config, 'manual');
        ctx.ui.notify(`备份已创建：${filename}`, 'info');
      }
      return;
    }
    next = restoreConfig(await readBackup(files[labels.indexOf(choice)]));
    const groups = Object.values(next.providers);
    const total = groups.reduce((sum, g) => sum + g.relays.length, 0);
    if (!await ctx.ui.confirm('确认恢复备份？', `${choice}\n将先备份当前配置，再以 ${groups.length} 个 Provider、${total} 条线路替换全部配置，包括默认配置、自定义模型、设置和当前选择。生效站点和密钥可能改变。${plaintext}`)) return;
  } catch {
    ctx.ui.notify('备份操作失败，请检查文件权限、配置格式及密钥或请求头中的命令和变量引用。', 'error');
    return;
  }
  await commit(next, 'restore');
  ctx.ui.notify('已恢复备份，其他已打开的会话请 /reload。', 'info');
}
