import { messages } from './index.ts';

export const welcomeText = messages({
  title: '欢迎使用 Relay · 选择开始方式',
  add: '添加第一条线路',
  models: '从 Pi 的 models.json 导入',
  profiles: '导入已有线路配置（JSON 文件）',
  help: '快速帮助',
  guide: '每条线路为一个 Provider 保存服务地址和 API Key。请只使用可信站点，密钥以明文保存。\n手动添加时可选择立即切换或仅保存。导入前会显示预览，确认后才会保存，不会自动切换。\n运行 /relay，选择线路即可切换。按 Esc 返回。',
}, {
  title: 'Welcome to Relay · Choose how to get started',
  add: 'Add your first relay',
  models: 'Import from Pi models.json',
  profiles: 'Import existing relay profiles (JSON file)',
  help: 'Quick help',
  guide: 'A relay stores a provider URL and API key. Use only trusted sites. Keys are stored in plain text.\nWhen adding a relay, switch now or just save it. Imports require preview and confirmation and never switch relays.\nRun /relay and select a relay to switch. Press Esc to go back.',
});
