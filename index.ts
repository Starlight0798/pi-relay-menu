import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { validateHeaderName, validateHeaderValue } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

type Relay = {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  api?: string;
  modelMap?: Record<string, string>;
  headers?: Record<string, string>;
  compat?: Record<string, unknown>;
};

type ProviderProfiles = {
  current?: string;
  relays: Relay[];
};

type RelayConfig = {
  version: 1;
  providers: Record<string, ProviderProfiles>;
};

const CONFIG_FILE = "relay-profiles.json";
const STATUS_KEY = "pi-relay-menu";

function agentDir(): string {
  return process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent");
}

function configPath(): string {
  return join(agentDir(), CONFIG_FILE);
}

function emptyConfig(): RelayConfig {
  return { version: 1, providers: {} };
}

async function loadConfig(): Promise<RelayConfig> {
  try {
    const raw = await readFile(configPath(), "utf8");
    const parsed = JSON.parse(raw) as Partial<RelayConfig>;
    if (!parsed || !parsed.providers || typeof parsed.providers !== "object" || Array.isArray(parsed.providers)) {
      throw new Error("providers must be an object");
    }
    for (const [provider, group] of Object.entries(parsed.providers)) {
      if (!Array.isArray(group?.relays) || !group.relays.every(isRelay)) {
        throw new Error(`${provider}: 中转站配置或 modelMap 无效，请检查模型 ID 是否为非空字符串`);
      }
      for (const relay of group.relays) validateOverrides(relay);
      if (new Set(group.relays.map((r) => r.id)).size !== group.relays.length) {
        throw new Error(`${provider}: 中转站 id 重复`);
      }
    }
    return { version: 1, providers: parsed.providers };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return emptyConfig();
    if (error instanceof SyntaxError) throw new Error(`${configPath()} 不是合法 JSON，请检查格式`);
    throw new Error(`无法读取 ${configPath()}: ${(error as Error).message}`);
  }
}

function isRelay(value: unknown): value is Relay {
  if (!value || typeof value !== "object") return false;
  const relay = value as Partial<Relay>;
  const map = relay.modelMap;
  if (map !== undefined && (!map || typeof map !== "object" || Array.isArray(map) ||
    !Object.entries(map).every(([id, target]) => id && id === id.trim() &&
      typeof target === "string" && target && target === target.trim()))) return false;
  return typeof relay.id === "string" && typeof relay.name === "string" &&
    typeof relay.baseUrl === "string" && typeof relay.apiKey === "string";
}

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function validateOverrides(relay: Relay) {
  const { headers, compat, name } = relay;
  if (headers !== undefined) {
    if (!isObject(headers)) throw new Error(`${name}: headers 必须是 JSON 对象`);
    const seen = new Set<string>();
    for (const [key, value] of Object.entries(headers)) {
      const lower = key.toLowerCase();
      if (seen.has(lower)) throw new Error(`${name}: headers 中有重复的请求头 ${key}`);
      seen.add(lower);
      try {
        validateHeaderName(key);
        if (lower === "__proto__" || typeof value !== "string" || !value.trim() || value.trimStart().startsWith("!")) throw new Error();
        validateHeaderValue(key, value);
      } catch {
        throw new Error(`${name}: headers 必须使用合法的 HTTP 头名和非空字符串值，不支持 !命令`);
      }
    }
  }
  if (compat !== undefined) {
    if (!isObject(compat)) throw new Error(`${name}: compat 必须是 JSON 对象`);
    for (const [key, value] of Object.entries(compat)) {
      if (!key.trim() || key === "__proto__" || value === null ||
          (/^(supports|requires|sendSessionAffinityHeaders)/.test(key) && typeof value !== "boolean") ||
          (key === "maxTokensField" && value !== "max_tokens" && value !== "max_completion_tokens") ||
          (key === "thinkingFormat" && typeof value !== "string") ||
          (nestedCompat.includes(key) && !isObject(value))) {
        throw new Error(`${name}: compat.${key} 的值无效`);
      }
    }
  }
}

// Match Pi's merge semantics for routing and chat-template dictionaries.
const nestedCompat = ["openRouterRouting", "vercelGatewayRouting", "chatTemplateKwargs", "chatTemplateArgs"];
function mergeCompat(base: Relay["compat"], patch: Relay["compat"]) {
  if (!patch) return base;
  const merged = { ...base, ...patch };
  for (const key of nestedCompat) {
    const original = base?.[key], override = patch[key];
    if (isObject(original) && isObject(override)) merged[key] = { ...original, ...override };
  }
  return merged;
}

async function saveConfig(config: RelayConfig): Promise<void> {
  const dir = agentDir();
  await mkdir(dir, { recursive: true });
  const target = configPath();
  const temp = `${target}.${process.pid}.tmp`;
  await writeFile(temp, `${JSON.stringify(config, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  await rename(temp, target);
}

function makeId(name: string, baseUrl: string, existing: Relay[]): string {
  const seed = (name || new URL(baseUrl).hostname || "relay")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "relay";
  let id = seed;
  let index = 2;
  while (existing.some((relay) => relay.id === id)) id = `${seed}-${index++}`;
  return id;
}

function providerChoices(config: RelayConfig): string[] {
  return Object.keys(config.providers).filter((provider) => config.providers[provider]?.relays.length);
}

function relayLabel(relay: Relay, current: boolean): string {
  return `${current ? "✓ " : "  "}${relay.name}  (${relay.baseUrl})`;
}

async function chooseProvider(config: RelayConfig, preferred: string | undefined, ctx: ExtensionContext): Promise<string | undefined> {
  const providers = providerChoices(config);
  if (!providers.length) return undefined;
  if (preferred && providers.includes(preferred)) return preferred;
  if (providers.length === 1) return providers[0];
  return (await ctx.ui.select("选择要切换的 Provider", providers)) ?? undefined;
}

// A different Pi process can change the file without switching this session's endpoint.
type Runtime = { pi: ExtensionAPI; active: Map<string, Relay> };

function needsCatalog(relay: Relay) {
  return !!relay.api || Object.keys(relay.compat ?? {}).length > 0;
}

function relayModels(registry: ExtensionContext["modelRegistry"], provider: string, relay: Relay) {
  const chat = registry.getModelsOfType("chat", provider).filter((m) => m.api !== "pi-virtual");
  if (!chat.length) throw new Error(`${provider} 没有可应用 compat 或 api 的聊天模型`);
  // Supplying models replaces the whole catalog. Preserve all model types and metadata.
  return [
    ...chat.map((model) => ({
      ...model, baseUrl: relay.baseUrl, api: relay.api || model.api,
      compat: mergeCompat(model.compat, relay.compat),
    })),
    ...registry.getModelsOfType("image", provider).map((model) => ({ ...model, baseUrl: relay.baseUrl })),
    ...registry.getModelsOfType("classifier", provider).map((model) => ({ ...model, baseUrl: relay.baseUrl })),
  ];
}

function registerRelay({ pi, active }: Runtime, provider: string, relay: Relay, ctx?: ExtensionContext) {
  // Pi retains absent registration fields. Remove our previous overlay before reading
  // the baseline so neither headers nor copied model capabilities leak across sites.
  const previous = active.get(provider);
  const oldConfig = previous && ctx?.modelRegistry.getRegisteredProviderConfig(provider);
  if (previous) pi.unregisterProvider(provider);
  try {
    const models = ctx && needsCatalog(relay) ? relayModels(ctx.modelRegistry, provider, relay) : undefined;
    pi.registerProvider(provider, {
      baseUrl: relay.baseUrl, apiKey: relay.apiKey, headers: relay.headers, models,
    });
    active.set(provider, relay);
  } catch (error) {
    if (oldConfig) pi.registerProvider(provider, oldConfig);
    throw error;
  }
}

async function applyRelay(runtime: Runtime, ctx: ExtensionContext, provider: string, relay: Relay) {
  registerRelay(runtime, provider, relay, ctx);

  const currentModel = ctx.model;
  if (currentModel?.provider === provider) {
    const refreshed = ctx.modelRegistry.find(provider, currentModel.id);
    if (!refreshed || !(await runtime.pi.setModel(refreshed))) {
      throw new Error(`无法刷新 ${provider}/${currentModel.id}，请重新加载 Pi`);
    }
  }

  ctx.ui.setStatus(STATUS_KEY, `${provider}: ${relay.name}`);
  ctx.ui.notify(`已切换到 ${relay.name}`, "info");
}

async function switchRelay(runtime: Runtime, ctx: ExtensionContext, providerHint?: string): Promise<void> {
  const config = await loadConfig();
  const provider = await chooseProvider(config, providerHint || ctx.model?.provider, ctx);
  if (!provider) {
    ctx.ui.notify(`没有配置中转站。请先运行 /relay add`, "warning");
    return;
  }
  const profiles = config.providers[provider];
  if (!profiles?.relays.length) {
    ctx.ui.notify(`Provider ${provider} 没有中转站配置`, "warning");
    return;
  }
  const current = runtime.active.get(provider)?.id;
  const selected = await ctx.ui.select(
    `切换 ${provider} 中转站`,
    profiles.relays.map((relay) => relayLabel(relay, relay.id === current)),
  );
  if (!selected) return;
  const index = profiles.relays.findIndex((relay) => relayLabel(relay, relay.id === current) === selected);
  const relay = profiles.relays[index];
  if (!relay) return;

  profiles.current = relay.id;
  await saveConfig(config);
  await applyRelay(runtime, ctx, provider, relay);
}

async function addRelay(runtime: Runtime, ctx: ExtensionContext): Promise<void> {
  const config = await loadConfig();
  const provider = (await ctx.ui.input("Provider 名称（例如 openai）", ctx.model?.provider || "openai"))?.trim();
  if (!provider) return;
  const name = (await ctx.ui.input("中转站名称", "我的中转站"))?.trim();
  if (!name) return;
  const baseUrl = (await ctx.ui.input("Base URL", "https://example.com/v1"))?.trim();
  if (!baseUrl) return;
  try {
    new URL(baseUrl);
  } catch {
    ctx.ui.notify("Base URL 不是有效 URL", "error");
    return;
  }
  const apiKey = (await ctx.ui.input("API Key（将明文写入 JSON）", ""))?.trim();
  if (!apiKey) return;
  const api = (await ctx.ui.input("API 类型（可留空以沿用 Provider 默认值）", ""))?.trim() || undefined;
  const group = config.providers[provider] ?? { relays: [] };
  const relay: Relay = { id: makeId(name, baseUrl, group.relays), name, baseUrl, apiKey, ...(api ? { api } : {}) };
  group.relays.push(relay);
  const useNow = await ctx.ui.confirm("立即使用？", name);
  if (useNow) group.current = relay.id;
  config.providers[provider] = group;
  await saveConfig(config);
  ctx.ui.notify(`已保存 ${name} 到 ${configPath()}`, "info");
  if (useNow) await applyRelay(runtime, ctx, provider, relay);
}

async function removeRelay(runtime: Runtime, ctx: ExtensionContext): Promise<void> {
  const config = await loadConfig();
  const provider = await chooseProvider(config, ctx.model?.provider, ctx);
  if (!provider) return;
  const group = config.providers[provider];
  const selected = await ctx.ui.select("选择要删除的中转站", group.relays.map((relay) => relay.name));
  if (!selected) return;
  const relay = group.relays.find((item) => item.name === selected);
  if (!relay) return;
  const isActive = runtime.active.get(provider)?.id === relay.id;
  const note = isActive ? `\n将取消本站覆盖，恢复 ${provider} 原有配置。` : "";
  if (!(await ctx.ui.confirm("确认删除？", `${relay.name}\n${relay.baseUrl}${note}`))) return;
  group.relays = group.relays.filter((item) => item.id !== relay.id);
  if (group.current === relay.id) delete group.current;
  if (!group.relays.length) delete config.providers[provider];
  await saveConfig(config);
  if (isActive) {
    runtime.pi.unregisterProvider(provider);
    runtime.active.delete(provider);
    ctx.ui.setStatus(STATUS_KEY, undefined);
  }
  ctx.ui.notify(`已删除 ${relay.name}`, "info");
}

async function editRelay(runtime: Runtime, ctx: ExtensionContext): Promise<void> {
  const config = await loadConfig();
  const provider = await chooseProvider(config, ctx.model?.provider, ctx);
  if (!provider) return;
  const group = config.providers[provider];
  const selected = await ctx.ui.select("选择要编辑的中转站", group.relays.map((relay) => relay.name));
  if (!selected) return;
  const relay = group.relays.find((item) => item.name === selected);
  if (!relay) return;
  const name = (await ctx.ui.input("名称", relay.name))?.trim() || relay.name;
  const baseUrl = (await ctx.ui.input("Base URL", relay.baseUrl))?.trim() || relay.baseUrl;
  const apiKey = (await ctx.ui.input("API Key（明文）", relay.apiKey))?.trim() || relay.apiKey;
  const api = (await ctx.ui.input("API 类型（留空表示沿用默认）", relay.api || ""))?.trim() || undefined;
  Object.assign(relay, { name, baseUrl, apiKey, ...(api ? { api } : {}) });
  if (!api) delete relay.api;
  await saveConfig(config);
  ctx.ui.notify(`已更新 ${name}`, "info");
  if (runtime.active.get(provider)?.id === relay.id) await applyRelay(runtime, ctx, provider, relay);
}

async function chooseRelay({ active }: Runtime, ctx: ExtensionContext, title: string) {
  const config = await loadConfig();
  const choices = Object.entries(config.providers).flatMap(([provider, group]) =>
    group.relays.map((relay) => ({ provider, relay, label: `${provider} / ${relayLabel(relay, active.get(provider)?.id === relay.id)}` })),
  );
  if (!choices.length) return ctx.ui.notify("请先运行 /relay add 添加中转站", "warning");
  const labels = choices.map(({ label }, i) => `${i + 1}. ${label}`);
  const selected = await ctx.ui.select(`${title}：选择中转站`, labels);
  if (!selected) return;
  return { config, ...choices[labels.indexOf(selected)] };
}

async function advanced(runtime: Runtime, ctx: ExtensionContext) {
  const choice = await chooseRelay(runtime, ctx, "高级配置");
  if (!choice) return;
  const { provider, relay, config } = choice;
  const action = await ctx.ui.select(`${relay.name}：仅编辑本站覆盖项`, ["User-Agent", "headers", "compat"]);
  if (!action) return;
  const field = action === "compat" ? "compat" : "headers";
  if (action === "User-Agent") {
    const headers = { ...relay.headers };
    const key = Object.keys(headers).find((k) => k.toLowerCase() === "user-agent") ?? "User-Agent";
    const ua = (await ctx.ui.editor("User-Agent（清空恢复继承）", headers[key] ?? ""))?.trim();
    if (ua === undefined) return;
    if (ua) headers[key] = ua;
    else delete headers[key];
    relay.headers = headers;
  } else {
    const text = await ctx.ui.editor(`${relay.name} / ${field}（JSON 对象；{} 恢复继承）`, JSON.stringify(relay[field] ?? {}, null, 2));
    if (text === undefined) return;
    try {
      relay[field] = JSON.parse(text);
    } catch {
      throw new Error(`${field} 不是合法 JSON，未保存`);
    }
  }
  validateOverrides(relay);
  if (!Object.keys(relay[field] ?? {}).length) delete relay[field];
  if (!(await ctx.ui.confirm("保存高级配置？", `${provider} / ${relay.name}：${action}`))) return;
  const current = runtime.active.get(provider);
  if (current?.id === relay.id) {
    if (current.baseUrl !== relay.baseUrl || current.apiKey !== relay.apiKey) {
      throw new Error("本站地址或凭据已在别处更改，请先重新选择中转站");
    }
    await applyRelay(runtime, ctx, provider, relay);
  }
  await saveConfig(config);
  ctx.ui.notify(`${relay.name}：已保存 ${action}`, "info");
}

async function mapModel(runtime: Runtime, ctx: ExtensionContext) {
  const choiceRelay = await chooseRelay(runtime, ctx, "配置模型映射");
  if (!choiceRelay) return;
  const { active } = runtime;
  const { provider, relay, config } = choiceRelay;
  const map = new Map(Object.entries(relay.modelMap ?? {}));
  const ids = new Set(map.keys()); // Include stale mappings so they can still be removed.
  if (ctx.model?.provider === provider) ids.add(ctx.model.id);
  for (const model of ctx.modelRegistry.getAll()) {
    if (model.provider === provider) ids.add(model.id);
  }
  if (!ids.size) return ctx.ui.notify(`${provider} 没有可选模型`, "warning");
  const models = Array.from(ids, (id) => map.has(id) ? `${id} → ${map.get(id)}` : id);
  const choice = await ctx.ui.select(`${relay.name}：选择 Pi 模型`, models);
  if (!choice) return;
  const id = [...ids][models.indexOf(choice)];
  const target = (await ctx.ui.input(`${relay.name} / ${id}：站点模型 ID${map.has(id) ? "（留空删除映射）" : ""}`, map.get(id)))?.trim();
  if (target === undefined) return;
  if (!target || target === id) {
    if (!map.has(id) || !(await ctx.ui.confirm("删除映射？", `恢复发送 ${id}`))) return;
    map.delete(id);
  } else {
    map.set(id, target);
  }
  if (map.size) relay.modelMap = Object.fromEntries(map);
  else delete relay.modelMap;
  await saveConfig(config);
  const current = active.get(provider);
  if (current?.id === relay.id && current.baseUrl === relay.baseUrl) current.modelMap = relay.modelMap;
  ctx.ui.notify(`${relay.name}：${id} → ${map.get(id) ?? id}`, "info");
}

export default async function (pi: ExtensionAPI) {
  const runtime: Runtime = { pi, active: new Map() };
  pi.on("before_provider_request", ({ payload }, { model }) => {
    if (!model || !payload || typeof payload !== "object" || !("model" in payload)) return;
    const relay = runtime.active.get(model.provider);
    // Never overwrite another extension's rewrite or apply rules to another endpoint.
    if (!relay?.modelMap || model.baseUrl !== relay.baseUrl || payload.model !== model.id) return;
    if (Object.hasOwn(relay.modelMap, model.id)) {
      return { ...payload, model: relay.modelMap[model.id] };
    }
  });
  // Restore configured relays before Pi chooses the startup model.
  // The profile file is optional; an absent file leaves Pi unchanged.
  let startupError: string | undefined;
  try {
    const config = await loadConfig();
    for (const [provider, group] of Object.entries(config.providers)) {
      const relay = group.relays.find((item) => item.id === group.current);
      if (relay) registerRelay(runtime, provider, relay);
    }
  } catch (error) {
    startupError = (error as Error).message;
  }

  if (startupError) {
    pi.on("session_start", (_event, ctx) => {
      ctx.ui.notify(`pi-relay-menu 配置读取失败：${startupError}`, "error");
    });
  }

  // The model registry is first accessible at session_start. On registration Pi
  // refreshes the selected model; no model selection or default change is needed.
  pi.on("session_start", (_event, ctx) => {
    for (const [provider, relay] of runtime.active) {
      if (!needsCatalog(relay)) continue;
      try {
        registerRelay(runtime, provider, relay, ctx);
      } catch (error) {
        ctx.ui.notify(`${provider}：无法应用高级配置：${(error as Error).message}`, "error");
      }
    }
  });

  pi.registerCommand("relay", {
    description: "切换中转站；advanced 设置 User-Agent/headers/compat，map 映射模型，add/edit/remove 管理站点",
    handler: async (args, ctx) => {
      try {
        if (!ctx.isIdle()) return ctx.ui.notify("请等当前请求结束后再操作中转站", "warning");
        const action = args.trim().toLowerCase();
        if (action === "advanced") return await advanced(runtime, ctx);
        if (action === "map") return await mapModel(runtime, ctx);
        if (action === "add") return await addRelay(runtime, ctx);
        if (action === "remove") return await removeRelay(runtime, ctx);
        if (action === "edit") return await editRelay(runtime, ctx);
        await switchRelay(runtime, ctx, action || undefined);
      } catch (error) {
        ctx.ui.notify(`中转站操作失败：${(error as Error).message}`, "error");
      }
    },
  });

  pi.registerShortcut("ctrl+shift+r", {
    description: "打开中转站切换菜单",
    handler: async (ctx) => {
      try {
        if (!ctx.isIdle()) return ctx.ui.notify("请等当前请求结束后再切换中转站", "warning");
        await switchRelay(runtime, ctx);
      } catch (error) {
        ctx.ui.notify(`中转站切换失败：${(error as Error).message}`, "error");
      }
    },
  });
}
