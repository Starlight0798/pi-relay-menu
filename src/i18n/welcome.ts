import { messages } from './index.ts';

export const welcomeText = messages({
  title: '欢迎使用 Relay · 选择开始方式',
  intro: '已有地址和 Key？添加线路，核对并测试后再保存。已有配置？选择导入。',
  detected: '迁移会启用线路；只想复制配置、不切换，请选择导入。',
  add: '添加第一条线路',
  models: '从 Pi 的 models.json 导入',
  profiles: '导入已有线路配置（JSON 文件）',
  help: '快速帮助',
  guide: '1. 选择渠道。已有渠道可沿用 Pi 模型；新渠道请准备站点的对话协议和模型 ID。\n2. 为线路命名，填写可信的 Base URL 和 Key。Key 在本机明文保存，可改填 $NAME 引用环境变量。\n3. 保存前可以修改或测试。模型测试可能收费。仅保存不会切换线路。\n运行 /relay 选择线路，使用 /model 选择模型。Esc 返回。',
}, {
  title: 'Welcome to Relay · Choose how to get started',
  intro: 'Have a URL and key? Add a relay, then review and test it before saving. Already configured? Choose import.',
  detected: 'Migration activates relays. Choose import to copy settings without switching.',
  add: 'Add your first relay',
  models: 'Import from Pi models.json',
  profiles: 'Import existing relay profiles (JSON file)',
  help: 'Quick help',
  guide: '1. Choose a provider. Reuse Pi’s models or get the chat protocol and model ID from your new site.\n2. Name the relay and enter a trusted base URL and key. Keys are stored locally in plain text. Use $NAME to reference an environment variable instead.\n3. Edit or test before saving. Model tests may incur charges. You can save without switching.\nUse /relay to switch relays and /model to choose a model. Esc goes back.',
});
