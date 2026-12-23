import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, readdir, rename, rm, rmdir, unlink } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual as equal } from "node:util";
import type { RelayConfig } from "./types.ts";
import { validateConfig } from "./validation.ts";

const BACKUP_NAME = /^\d{16}-(?:manual|edit|remove|delete|restore|import|change)\.json$/;
const KEEP = 10;

export function agentDir(): string {
  const dir = process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent");
  return dir === "~" || dir.startsWith("~/") || dir.startsWith("~\\") ? join(homedir(), dir.slice(2)) : dir;
}

export function configPath(): string {
  return join(agentDir(), "relay-profiles.json");
}

function checked(value: unknown): RelayConfig {
  try {
    return validateConfig(value);
  } catch {
    throw new Error("中转站配置无效，请检查线路、modelMap 和插件设置");
  }
}

async function readConfig(path: string, allowMissing: boolean): Promise<RelayConfig> {
  let raw: string;
  try {
    const info = await lstat(path);
    if (!info.isFile() || info.nlink !== 1) throw new Error();
    const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const actual = await file.stat();
      if (actual.dev !== info.dev || actual.ino !== info.ino) throw new Error();
      raw = await file.readFile("utf8");
    } finally {
      await file.close();
    }
  } catch (error) {
    if (allowMissing && (error as NodeJS.ErrnoException).code === "ENOENT") return { version: 1, providers: {} };
    throw new Error("无法安全读取中转站配置或备份");
  }
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error("中转站配置或备份不是合法 JSON");
  }
  return checked(value);
}

export async function loadConfig(): Promise<RelayConfig> {
  return readConfig(configPath(), true);
}

async function atomicWrite(path: string, config: RelayConfig): Promise<void> {
  const temp = `${path}.${randomUUID()}.tmp`;
  const file = await open(temp, "wx", 0o600);
  try {
    try {
      await file.writeFile(`${JSON.stringify(config, null, 2)}\n`);
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(temp, path);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
}

async function withLock<T>(path: string, work: () => Promise<T>): Promise<T> {
  const lock = `${path}.lock`;
  const deadline = performance.now() + 5000;
  try {
    await mkdir(agentDir(), { recursive: true, mode: 0o700 });
  } catch {
    throw new Error("无法创建中转站配置目录");
  }
  // Never break a live writer's lock just because applying a relay is slow.
  for (;;) {
    try {
      await mkdir(lock, { mode: 0o700 });
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw new Error("无法获取中转站配置写锁");
      if (performance.now() >= deadline) throw new Error("配置写锁等待超时，请稍后重试；确认没有写入进程后可清理 relay-profiles.json.lock");
      await delay(20 + Math.random() * 50);
    }
  }
  try {
    return await work();
  } finally {
    try {
      await rmdir(lock);
    } catch {
      throw new Error("无法释放中转站配置写锁，请检查配置状态");
    }
  }
}

async function backupNames(dir: string, create = false): Promise<string[]> {
  try {
    if (create) await mkdir(dir, { recursive: true, mode: 0o700 });
    if (!(await lstat(dir)).isDirectory()) throw new Error();
    return (await readdir(dir, { withFileTypes: true }))
      .filter((entry) => entry.isFile() && BACKUP_NAME.test(entry.name))
      .map((entry) => entry.name).sort().reverse();
  } catch (error) {
    if (!create && (error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw new Error("无法安全访问中转站备份目录");
  }
}

export async function listBackups(): Promise<string[]> {
  return backupNames(`${configPath()}.backups`);
}

export async function readBackup(filename: string): Promise<RelayConfig> {
  const dir = `${configPath()}.backups`;
  if (!BACKUP_NAME.test(filename) || !(await backupNames(dir)).includes(filename)) {
    throw new Error("备份文件名无效或备份不存在");
  }
  return readConfig(join(dir, filename), false);
}

// Called only under the same lock as the main file, including during pruning.
async function backupLocked(path: string, config: RelayConfig, reason: string): Promise<string> {
  const dir = `${path}.backups`;
  const names = await backupNames(dir, true);
  // Keep lexical order even for multiple backups in one millisecond or a clock reset.
  const time = Math.max(Date.now(), Number(names[0]?.split("-")[0] ?? 0) + 1);
  if (!Number.isSafeInteger(time)) throw new Error("备份时间戳无效");
  const stamp = String(time).padStart(16, "0");
  const candidate = `${stamp}-${reason}.json`;
  const name = BACKUP_NAME.test(candidate) ? candidate : `${stamp}-change.json`;
  try {
    await atomicWrite(join(dir, name), config);
    for (const old of names.slice(KEEP - 1)) await unlink(join(dir, old));
    return name;
  } catch {
    throw new Error("无法保存或清理中转站备份");
  }
}

export async function createBackup(config: RelayConfig, reason: string): Promise<string> {
  const path = configPath();
  const snapshot = checked(structuredClone(config));
  return withLock(path, () => backupLocked(path, snapshot, reason));
}

function conflict(): never {
  throw new Error("中转站配置已被其他进程修改，存在冲突，请重新加载后重试");
}

function mergeValue<T>(base: T, next: T, latest: T): T {
  if (equal(base, next)) return latest;
  if (equal(base, latest) || equal(next, latest)) return next;
  return conflict();
}

function mergeMap<T>(
  base: Map<string, T>, next: Map<string, T>, latest: Map<string, T>,
  resolve: (a: T | undefined, b: T | undefined, c: T | undefined) => T | undefined = mergeValue,
): Map<string, T> {
  const merged = new Map(latest);
  for (const key of new Set([...base.keys(), ...next.keys()])) {
    const value = resolve(base.get(key), next.get(key), latest.get(key));
    if (value === undefined) merged.delete(key);
    else merged.set(key, value);
  }
  return merged;
}

type Group = RelayConfig["providers"][string];

function mergeGroup(base: Group | undefined, next: Group | undefined, latest: Group | undefined): Group | undefined {
  // Deleting a provider conflicts with any concurrent edit inside it.
  if (!next || !latest || equal(base, next) || equal(base, latest) || equal(next, latest)) {
    return mergeValue(base, next, latest);
  }
  const current = mergeValue(base?.current, next.current, latest.current);
  const byId = (group?: Group) => new Map(group?.relays.map((relay) => [relay.id, relay]));
  const merged = mergeMap(byId(base), byId(next), byId(latest));
  if (current !== undefined && (!merged.has(current) || merged.get(current)?.disabled)) conflict();
  const result = { ...latest, relays: [...merged.values()] };
  const defaults = mergeValue(base?.defaults, next.defaults, latest.defaults);
  const models = mergeValue(base?.models, next.models, latest.models);
  if (defaults === undefined) delete result.defaults;
  else result.defaults = defaults;
  if (models === undefined) delete result.models;
  else result.models = models;
  if (current === undefined) delete result.current;
  else result.current = current;
  return result;
}

function merge(base: RelayConfig, next: RelayConfig, latest: RelayConfig): RelayConfig {
  const providers = (config: RelayConfig) => new Map(Object.entries(config.providers));
  const settings = (config: RelayConfig) => new Map(Object.entries(config.settings ?? {}));
  const groups = mergeMap(providers(base), providers(next), providers(latest), mergeGroup);
  const options = mergeMap(settings(base), settings(next), settings(latest));
  const result = { ...latest, providers: Object.fromEntries(groups) };
  if (options.size || mergeValue(!!base.settings, !!next.settings, !!latest.settings)) {
    result.settings = Object.fromEntries(options);
  } else delete result.settings;
  return checked(result);
}

export async function transact(
  base: RelayConfig,
  next: RelayConfig,
  reason: string | undefined,
  apply: (merged: RelayConfig) => Promise<() => Promise<void>>,
): Promise<RelayConfig> {
  const path = configPath();
  const original = checked(structuredClone(base));
  const desired = checked(structuredClone(next));
  return withLock(path, async () => {
    const latest = await readConfig(path, true);
    if (reason === 'restore' && !equal(original, latest)) conflict();
    const merged = merge(original, desired, latest);
    const changed = !equal(latest, merged);
    if (changed && reason !== undefined) await backupLocked(path, latest, reason);
    let rollback: () => Promise<void>;
    try {
      rollback = await apply(structuredClone(merged));
    } catch (error) {
      if (error instanceof AggregateError) throw new Error('应用及回滚均失败，请立即 /reload 并检查当前会话');
      throw new Error('应用中转站配置失败，未写入配置。请检查 Provider、模型和协议，或重新选择线路');
    }
    if (changed) {
      try {
        await atomicWrite(path, merged);
      } catch {
        try {
          await rollback();
        } catch {
          throw new Error("保存中转站配置失败，回滚也失败，请检查当前会话");
        }
        throw new Error("保存中转站配置失败，已回滚当前会话");
      }
    }
    return merged;
  });
}
