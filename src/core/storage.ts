import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, readdir, rename, rm, rmdir, unlink } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual as equal } from "node:util";
import { coreText as t } from '../i18n/core.ts';
import type { Language } from '../i18n/index.ts';
import type { RelayConfig } from "./types.ts";
import { InvalidRelayUrl, validateConfig } from './validation.ts';

const BACKUP_NAME = /^\d{16}-(?:manual|edit|remove|delete|restore|import|export|migration|upgrade|change)\.json$/;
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
  } catch (error) {
    if (error instanceof InvalidRelayUrl) throw error;
    throw new Error(t.invalidConfig);
  }
}

type OnLanguage = (language?: Language) => void;
async function readConfig(path: string, allowMissing: boolean, onLanguage?: OnLanguage): Promise<RelayConfig> {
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
    if (allowMissing && (error as NodeJS.ErrnoException).code === "ENOENT") {
      onLanguage?.();
      return { version: 1, providers: {} };
    }
    throw new Error(t.unsafeRead);
  }
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error(t.invalidJson);
  }
  // Localize even validation errors. Backup previews and merge reads never change the UI.
  if (onLanguage) {
    const lang: unknown = (value as RelayConfig | null)?.settings?.language;
    if (lang === 'zh-CN' || lang === 'en' || lang === undefined) onLanguage(lang);
  }
  return checked(value);
}

export async function loadConfig(onLanguage?: OnLanguage): Promise<RelayConfig> {
  return readConfig(configPath(), true, onLanguage);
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
    throw new Error(t.cannotCreateDir);
  }
  // Never break a live writer's lock just because applying a relay is slow.
  for (;;) {
    try {
      await mkdir(lock, { mode: 0o700 });
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw new Error(t.cannotAcquireLock);
      if (performance.now() >= deadline) throw new Error(t.lockTimeout);
      await delay(20 + Math.random() * 50);
    }
  }
  try {
    return await work();
  } finally {
    try {
      await rmdir(lock);
    } catch {
      throw new Error(t.cannotReleaseLock);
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
    throw new Error(t.unsafeBackupDir);
  }
}

export async function listBackups(): Promise<string[]> {
  return backupNames(`${configPath()}.backups`);
}

export async function readBackup(filename: string): Promise<RelayConfig> {
  const dir = `${configPath()}.backups`;
  if (!BACKUP_NAME.test(filename) || !(await backupNames(dir)).includes(filename)) {
    throw new Error(t.invalidBackup);
  }
  return readConfig(join(dir, filename), false);
}

// Called only under the same lock as the main file, including during pruning.
async function backupLocked(path: string, config: RelayConfig, reason: string): Promise<string> {
  const dir = `${path}.backups`;
  const names = await backupNames(dir, true);
  // Keep lexical order even for multiple backups in one millisecond or a clock reset.
  const time = Math.max(Date.now(), Number(names[0]?.split("-")[0] ?? 0) + 1);
  if (!Number.isSafeInteger(time)) throw new Error(t.invalidTimestamp);
  const stamp = String(time).padStart(16, "0");
  const candidate = `${stamp}-${reason}.json`;
  const name = BACKUP_NAME.test(candidate) ? candidate : `${stamp}-change.json`;
  try {
    await atomicWrite(join(dir, name), config);
    for (const old of names.slice(KEEP - 1)) await unlink(join(dir, old));
    return name;
  } catch {
    throw new Error(t.saveBackupFailed);
  }
}

export async function createBackup(config: RelayConfig, reason: string): Promise<string> {
  const path = configPath();
  const snapshot = checked(structuredClone(config));
  return withLock(path, () => backupLocked(path, snapshot, reason));
}

function conflict(): never {
  throw new Error(t.conflict);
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
  // Merge the selection and its history atomically, never across two sessions.
  const selection = (g?: Group) => ({ current:g?.current, previous:g?.previous });
  const {current, previous} = mergeValue(selection(base), selection(next), selection(latest));
  const byId = (group?: Group) => new Map(group?.relays.map((relay) => [relay.id, relay]));
  const merged = mergeMap(byId(base), byId(next), byId(latest));
  if (current !== undefined && (!merged.has(current) || merged.get(current)?.disabled)) conflict();
  const result = { ...latest, relays: [...merged.values()] };
  const defaults = mergeValue(base?.defaults, next.defaults, latest.defaults);
  // A mode change and edits to any model definition affect the same effective catalog.
  const catalog = (group?: Group) => {
    if (!group) return {};
    const {relays, defaults, current, previous, ...fields} = group;
    return fields;
  };
  const definitions = mergeValue(catalog(base), catalog(next), catalog(latest));
  if (defaults === undefined) delete result.defaults;
  else result.defaults = defaults;
  for (const field of Object.keys(catalog(latest))) Reflect.deleteProperty(result, field);
  Object.assign(result, definitions);
  if (current === undefined) delete result.current;
  else result.current = current;
  if (previous === undefined) delete result.previous;
  else if (!merged.has(previous) || merged.get(previous)?.disabled) conflict();
  else result.previous = previous;
  return result;
}

function merge(base: RelayConfig, next: RelayConfig, latest: RelayConfig): RelayConfig {
  const providers = (config: RelayConfig) => new Map(Object.entries(config.providers));
  const settings = (config: RelayConfig) => new Map(Object.entries(config.settings ?? {}));
  const groups = mergeMap(providers(base), providers(next), providers(latest), mergeGroup);
  const options = mergeMap(settings(base), settings(next), settings(latest));
  const result = { ...latest, version: mergeValue(base.version, next.version, latest.version), providers: Object.fromEntries(groups) };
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
    const backup = reason ?? (merged.version !== latest.version ? 'upgrade' : undefined);
    const name = changed && backup !== undefined ? await backupLocked(path, latest, backup) : undefined;
    // Retain the safety copy but never let a failed attempt shadow the last successful undo.
    async function failedMigration() {
      if (!name || reason !== 'migration') return;
      const dir = `${path}.backups`;
      try { await rename(join(dir,name), join(dir,name.replace('-migration.json','-change.json'))); }
      catch { throw new Error(t.saveBackupFailed); }
    }
    let rollback: () => Promise<void>;
    try {
      rollback = await apply(structuredClone(merged));
    } catch (error) {
      await failedMigration();
      if (error instanceof AggregateError) throw new Error(t.applyRollbackFailed);
      throw new Error(t.applyFailed);
    }
    if (changed) {
      try {
        await atomicWrite(path, merged);
      } catch {
        try {
          await rollback();
        } catch {
          await failedMigration();
          throw new Error(t.saveRollbackFailed);
        }
        await failedMigration();
        throw new Error(t.saveRolledBack);
      }
    }
    return merged;
  });
}
