import { messages } from './index.ts';

export const routeText = messages({
  native: 'Pi 原生配置',
  difference: '本会话：{0} · 磁盘：{1}',
  changed: '同一线路的设置不同',
  returnTitle: '{0} · 切回 Pi 原生配置？',
  returnPrompt: '磁盘：{0} → Pi 原生配置（清除选择和回切记录）\n本会话：{1} → Pi 原生配置\n不会停用或删除线路，也不会切换其他运行中的会话。',
  syncTitle: '{0} · 同步到磁盘保存的选择？',
  syncPrompt: '本会话：{0} → {1}\n只切换本会话，不改写磁盘配置。取消则保留本会话当前设置。',
  done: '{0} · 本会话已切换到 {1}',
}, {
  native: 'Native Pi',
  difference: 'This session: {0} · Saved: {1}',
  changed: 'Same relay, different settings',
  returnTitle: '{0} · Return to native Pi?',
  returnPrompt: 'Disk: {0} → Native Pi (clear selection and switch-back history)\nThis session: {1} → Native Pi\nNo relays will be disabled or deleted. Other running sessions will not switch.',
  syncTitle: '{0} · Sync to the saved selection?',
  syncPrompt: 'This session: {0} → {1}\nOnly this session will switch. Nothing will be written to disk. Cancel to keep this session unchanged.',
  done: '{0} · This session switched to {1}',
});
