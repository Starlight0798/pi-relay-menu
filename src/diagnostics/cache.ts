import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { mkdir, open, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { agentDir } from "../core/storage.ts";
import type { RelayConfig } from "../core/types.ts";
import { resolveRelay } from '../core/provider.ts';
import { diagnosticText as t } from '../i18n/diagnostics.ts';
import { modes, outcomes } from "./probes.ts";
import type { Result, Target } from "./probes.ts";

const ttl = 15 * 60 * 1000;
const path = () => join(agentDir(), "relay-diagnostics.json");

export function targets(config: RelayConfig): Target[] {
  return Object.entries(config.providers).flatMap(([provider, group]) =>
    group.relays.filter(relay => !relay.disabled).map(relay => ({ provider, relay: resolveRelay(group, relay) })));
}

// A changed endpoint, protocol, credential or mapping must not inherit the previous result.
function fingerprint({ provider, relay }: Target, config: RelayConfig) {
  const { id, baseUrl, apiKey, api, headers, modelMap, compat } = relay;
  return createHash("sha256").update(JSON.stringify([
    provider, id, baseUrl, apiKey, api, headers, modelMap, compat, config.settings?.timeoutMs, config.providers[provider]?.models,
  ])).digest("hex");
}

async function recent(): Promise<Map<string, Result>> {
  const entries = new Map<string, Result>();
  let file;
  try {
    file = await open(path(), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return entries;
    throw error;
  }
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > 2 * 1024 * 1024) throw new Error(t.invalidCache);
    const data = JSON.parse(await file.readFile("utf8"));
    const now = Date.now();
    // The caller may have passed only one site's providers; retain other recent results.
    for (const [key, value] of Object.entries(data ?? {})) {
      if (!/^[a-f0-9]{64}$/.test(key) || !value || typeof value !== "object") continue;
      const { mode, outcome, ms, at } = value as Partial<Result>;
      if (typeof mode === "string" && Object.hasOwn(modes, mode) &&
          typeof outcome === "string" && Object.hasOwn(outcomes, outcome) &&
          typeof ms === "number" && Number.isSafeInteger(ms) && ms >= 0 &&
          typeof at === "number" && Number.isSafeInteger(at) && at <= now && now - at < ttl) {
        entries.set(key, { mode, outcome, ms, at });
      }
    }
    return entries;
  } finally {
    await file.close();
  }
}

export async function saveResults(config: RelayConfig, results: Map<Target, Result>) {
  let entries;
  try {
    entries = await recent();
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    entries = new Map<string, Result>(); // Replace malformed cache with fresh measurements only.
  }
  for (const [target, result] of results) {
    const key = fingerprint(target, config);
    if ((entries.get(key)?.at ?? 0) <= result.at) entries.set(key, result);
  }
  await mkdir(agentDir(), { recursive: true, mode: 0o700 });
  const destination = path();
  const temp = `${destination}.${randomUUID()}.tmp`;
  const file = await open(temp, "wx", 0o600);
  try {
    try {
      await file.writeFile(JSON.stringify(Object.fromEntries(entries)));
    } finally {
      await file.close();
    }
    await rename(temp, destination);
  } finally {
    await rm(temp, { force: true });
  }
}

export async function latencyLabels(config: RelayConfig, warn?: () => void): Promise<Map<string, string>> {
  const labels = new Map<string, string>();
  // Optional display data only: unreadable cache cannot prevent relay selection or trigger a probe.
  const entries = await recent().catch(() => { warn?.(); return undefined; });
  if (!entries) return labels;
  for (const target of targets(config)) {
    const result = entries.get(fingerprint(target, config));
    if (!result) continue;
    const { mode, outcome, ms } = result;
    const label = outcome === "ok" ? `${ms}ms` : outcomes[outcome];
    labels.set(`${target.provider}:${target.relay.id}`, `${modes[mode]} ${label}`);
  }
  return labels;
}
