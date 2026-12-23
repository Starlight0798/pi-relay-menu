import type { ProviderModelConfig } from '@earendil-works/pi-coding-agent';
import type { Language } from '../i18n/index.ts';
export type Relay = {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  authHeader?: boolean;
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
export type ModelMode = 'inherit' | 'merge' | 'replace';

// Pi's registration types require materialized defaults; profiles store sparse definitions.
type Definition<T extends ProviderModelConfig> = Pick<T, 'id' | 'type'> & Partial<Omit<T, 'id' | 'type' | 'baseUrl' | 'compat'>>;
export type ChatModel = Definition<Extract<ProviderModelConfig, { type?: 'chat' }>> & { compat?: Relay['compat'] };
export type ImageModel = Definition<Extract<ProviderModelConfig, { type: 'image' }>>;
export type ClassifierModel = Definition<Extract<ProviderModelConfig, { type: 'classifier' }>> & {
  contextWindow: number;
  compat?: Relay['compat'];
};
export type CustomModel = ChatModel | ImageModel | ClassifierModel;

type Override<T extends CustomModel> = Partial<Omit<T, 'type' | 'id' | 'api' | 'baseUrl' | 'cost' | 'rank' | 'label'>> & {
  cost?: Partial<ProviderModelConfig['cost']>;
};
export type ModelOverride = Override<ChatModel>;
export type ImageModelOverride = Override<ImageModel>;
export type ClassifierModelOverride = Override<ClassifierModel>;
export type ProviderProfiles = {
  providerName?: string;
  current?: string;
  previous?: string;
  relays: Relay[];
  defaults?: ProviderDefaults;
  modelMode?: ModelMode;
  models?: CustomModel[];
  modelOverrides?: Record<string, ModelOverride>;
  imageModelOverrides?: Record<string, ImageModelOverride>;
  classifierModelOverrides?: Record<string, ClassifierModelOverride>;
};
export type RelayConfig = {
  version: 1 | 2;
  providers: Record<string, ProviderProfiles>;
  settings?: { language?: Language; timeoutMs?: number; hideStatus?: boolean; sort?: 'recent' | 'name' | 'original' };
};
export type Commit = (next: RelayConfig, reason?: string) => Promise<void>;
