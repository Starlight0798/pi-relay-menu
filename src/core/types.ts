import type { Language } from '../i18n/index.ts';
export type Relay = {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  api?: string;
  modelMap?: Record<string, string>;
  headers?: Record<string, string>;
  compat?: Record<string, unknown>;
  favorite?: boolean;
  disabled?: boolean;
  note?: string;
  lastUsed?: number;
};

export type ProviderDefaults = Pick<Relay, 'api' | 'headers' | 'compat'>;
export type CustomModel = {
  id: string;
  name?: string;
  api?: string;
  reasoning?: boolean;
  thinkingLevelMap?: Partial<Record<'off'|'minimal'|'low'|'medium'|'high'|'xhigh'|'max', string | null>>;
  input?: ('text' | 'image')[];
  cost?: Record<'input'|'output'|'cacheRead'|'cacheWrite', number>;
  contextWindow?: number;
  maxTokens?: number;
  compat?: Relay['compat'];
};
export type ProviderProfiles = {
  current?: string;
  previous?: string;
  relays: Relay[];
  defaults?: ProviderDefaults;
  models?: CustomModel[];
};
export type RelayConfig = {
  version: 1;
  providers: Record<string, ProviderProfiles>;
  settings?: { language?: Language; timeoutMs?: number; hideStatus?: boolean; sort?: 'recent' | 'name' | 'original' };
};
export type Commit = (next: RelayConfig, reason?: string) => Promise<void>;
