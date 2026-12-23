import { messages } from './index.ts';

export const nativeText = messages({
  detected: '检测到 Pi 的 models.json · 选择开始方式',
  migrate: '一键迁移并启用 models.json',
  models: '管理模型与覆盖项',
  inspect: '查看生效配置',
  export: '导出 Pi 原生 models.json',
  undo: '撤销最近一次迁移',
  missing: '未找到迁移前的备份。请检查 /relay backup。',
  warning: '恢复到以下迁移前的完整 Relay 快照，包括当时的线路和偏好设置。之后的改动会被替换；恢复前会备份当前状态。请确认原 models.json 仍在原位。',
  restored: '迁移前的配置已恢复。',
  unsafe: 'Pi 原生配置仍可能提供站点专属请求头。切换站点前，请先备份并移除对应的原生配置，然后重启 Pi。',
  baseline: '无法在独立模型目录中验证迁移。未保存更改，请保留 models.json。',
}, {
  detected: 'Pi models.json detected · Choose how to get started',
  migrate: 'Migrate and activate models.json',
  models: 'Manage models and overrides',
  inspect: 'Inspect effective configuration',
  export: 'Export native Pi models.json',
  undo: 'Undo last migration',
  missing: 'No pre-migration snapshot found. Check /relay backup.',
  warning: 'Restore this complete pre-migration Relay snapshot, including selections and preferences? Later edits will be replaced. Relay will back up the current state first. Make sure the original models.json is in place.',
  restored: 'Restored the pre-migration configuration.',
  unsafe: 'Native Pi settings may still supply site-specific headers. Before switching endpoints, back up and remove the corresponding native entry and restart Pi.',
  baseline: 'Could not verify migration against an independent model catalog. Changes not saved; keep models.json.',
});
