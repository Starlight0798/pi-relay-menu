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

export type ProviderProfiles = { current?: string; relays: Relay[] };
export type RelayConfig = {
  version: 1;
  providers: Record<string, ProviderProfiles>;
  settings?: { timeoutMs?: number; hideStatus?: boolean; sort?: 'recent' | 'name' | 'original' };
};
export type Commit = (next: RelayConfig, reason?: string) => Promise<void>;
