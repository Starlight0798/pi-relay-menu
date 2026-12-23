import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

type Relay = {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  api?: string;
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
    if (!parsed || typeof parsed !== "object" || !parsed.providers || typeof parsed.providers !== "object") {
      throw new Error("providers must be an object");
    }
    return {
      version: 1,
      providers: Object.fromEntries(
        Object.entries(parsed.providers).map(([provider, value]) => [
          provider,
          {
            current: typeof value?.current === "string" ? value.current : undefined,
            relays: Array.isArray(value?.relays) ? value.relays.filter(isRelay) : [],
          },
        ]),
      ),
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return emptyConfig();
    throw new Error(`无法读取 ${configPath()}: ${(error as Error).message}`);
  }
}

function isRelay(value: unknown): value is Relay {
  if (!value || typeof value !== "object") return false;
  const relay = value as Partial<Relay>;
  return typeof relay.id === "string" && typeof relay.name === "string" &&
    typeof relay.baseUrl === "string" && typeof relay.apiKey === "string";
}

async function saveConfig(config: RelayConfig): Promise<void> {
  const dir = agentDir();
  await mkdir(dir, { recursive: true });
  const target = configPath();
  const temp = `${target}.${process.pid}.tmp`;
  await writeFile(temp, `${JSON.stringify(config, null, 2)}\n`, "utf8");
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

async function chooseProvider(config: RelayConfig, preferred: string | undefined, ctx: any): Promise<string | undefined> {
  const providers = providerChoices(config);
  if (!providers.length) return undefined;
  if (preferred && providers.includes(preferred)) return preferred;
  if (providers.length === 1) return providers[0];
  return (await ctx.ui.select("选择要切换的 Provider", providers)) ?? undefined;
}

async function applyRelay(pi: ExtensionAPI, ctx: any, provider: string, relay: Relay): Promise<boolean> {
  const providerConfig: Record<string, string> = {
    baseUrl: relay.baseUrl,
    apiKey: relay.apiKey,
  };
  if (relay.api) providerConfig.api = relay.api;

  // Do not provide models here: Pi keeps the built-in catalog for this provider.
  pi.registerProvider(provider, providerConfig as any);

  const currentModel = ctx.model;
  if (currentModel?.provider === provider) {
    const refreshed = ctx.modelRegistry.find(provider, currentModel.id);
    if (refreshed) await pi.setModel(refreshed);
  }

  ctx.ui.setStatus(STATUS_KEY, `${provider}: ${relay.name}`);
  ctx.ui.notify(`已切换到 ${relay.name}`, "info");
  return true;
}

async function switchRelay(pi: ExtensionAPI, ctx: any, providerHint?: string): Promise<void> {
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
  const current = profiles.current;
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
  await applyRelay(pi, ctx, provider, relay);
}

async function addRelay(pi: ExtensionAPI, ctx: any): Promise<void> {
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
  group.current ??= relay.id;
  config.providers[provider] = group;
  await saveConfig(config);
  ctx.ui.notify(`已保存 ${name} 到 ${configPath()}`, "info");
  if (await ctx.ui.confirm("立即使用？", name)) {
    await applyRelay(pi, ctx, provider, relay);
  }
}

async function removeRelay(pi: ExtensionAPI, ctx: any): Promise<void> {
  const config = await loadConfig();
  const provider = await chooseProvider(config, ctx.model?.provider, ctx);
  if (!provider) return;
  const group = config.providers[provider];
  const selected = await ctx.ui.select("选择要删除的中转站", group.relays.map((relay) => relay.name));
  if (!selected) return;
  const relay = group.relays.find((item) => item.name === selected);
  if (!relay || !(await ctx.ui.confirm("确认删除？", `${relay.name}\n${relay.baseUrl}`))) return;
  group.relays = group.relays.filter((item) => item.id !== relay.id);
  if (group.current === relay.id) group.current = group.relays[0]?.id;
  if (!group.relays.length) delete config.providers[provider];
  await saveConfig(config);
  ctx.ui.notify(`已删除 ${relay.name}`, "info");
}

async function editRelay(pi: ExtensionAPI, ctx: any): Promise<void> {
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
  if (group.current === relay.id) await applyRelay(pi, ctx, provider, relay);
}

export default async function (pi: ExtensionAPI) {
  // Restore configured relays before Pi chooses the startup model.
  // The profile file is optional; an absent file leaves Pi unchanged.
  let startupError: string | undefined;
  try {
    const config = await loadConfig();
    for (const [provider, group] of Object.entries(config.providers)) {
      const relay = group.relays.find((item) => item.id === group.current);
      if (relay) {
        const providerConfig: Record<string, string> = { baseUrl: relay.baseUrl, apiKey: relay.apiKey };
        if (relay.api) providerConfig.api = relay.api;
        pi.registerProvider(provider, providerConfig as any);
      }
    }
  } catch (error) {
    startupError = (error as Error).message;
  }

  if (startupError) {
    pi.on("session_start", (_event, ctx) => {
      ctx.ui.notify(`pi-relay-menu 配置读取失败：${startupError}`, "error");
    });
  }

  pi.registerCommand("relay", {
    description: "管理和切换 Pi 中转站",
    handler: async (args, ctx) => {
      try {
        const action = args.trim().toLowerCase();
        if (action === "add") return await addRelay(pi, ctx);
        if (action === "remove") return await removeRelay(pi, ctx);
        if (action === "edit") return await editRelay(pi, ctx);
        await switchRelay(pi, ctx, action || undefined);
      } catch (error) {
        ctx.ui.notify(`中转站操作失败：${(error as Error).message}`, "error");
      }
    },
  });

  pi.registerShortcut("ctrl+shift+r", {
    description: "打开中转站切换菜单",
    handler: async (ctx) => {
      try {
        await switchRelay(pi, ctx);
      } catch (error) {
        ctx.ui.notify(`中转站切换失败：${(error as Error).message}`, "error");
      }
    },
  });
}
