import { once } from "node:events";
import { request as httpRequest, validateHeaderName, validateHeaderValue } from "node:http";
import { request as httpsRequest } from "node:https";
import { connect, isIP } from "node:net";
import { connect as secure } from "node:tls";
import type { Relay } from "../core/types.ts";
import type { ResolvedRelay } from '../core/provider.ts';
import { diagnosticText as t } from '../i18n/diagnostics.ts';

export const modes = {
  get network() { return t.network; },
  get auth() { return t.auth; },
  get model() { return t.modelRequest; },
};
export type Mode = keyof typeof modes;
export const outcomes = {
  get ok() { return t.ok; },
  get url() { return t.url; },
  get api() { return t.api; },
  get model() { return t.model; },
  get credentials() { return t.credentials; },
  get list() { return t.list; },
  get dns() { return t.dns; },
  get tcp() { return t.tcp; },
  get tls() { return t.tls; },
  get timeout() { return t.timeout; },
  get redirect() { return t.redirect; },
  get denied() { return t.denied; },
  get limited() { return t.limited; },
  get missing() { return t.missing; },
  get client() { return t.client; },
  get server() { return t.server; },
  get invalid() { return t.invalid; },
  get large() { return t.large; },
  get transport() { return t.transport; },
};
export type Outcome = keyof typeof outcomes;
export type Result = { mode: Mode; outcome: Outcome; ms: number; at: number };
export type Target = { provider: string; relay: ResolvedRelay };
export type Model = { api: string; id: string };
export type DiscoveredModel = Model;
export type Discovery = { outcome: Outcome; models: DiscoveredModel[]; details: string[] };

type Request = { url: URL; headers: Record<string, string>; body?: string; field: string; api?: string; discovery?: boolean };
export type Plan = { mode: Mode; origin: string; api?: string; model?: string; request?: Request; skip?: Outcome };

function headersFor(relay: Relay, auth: Record<string, string>) {
  const headers: Record<string, string> = { ...auth, "content-type": "application/json" };
  // Never resolve environment variables, shell commands or Pi session credentials.
  if (!relay.apiKey.trim() || /^!|\$/.test(relay.apiKey.trimStart())) return;
  try {
    for (const [name, value] of Object.entries(relay.headers ?? {})) {
      const key = name.toLowerCase();
      if (/^(host|connection|upgrade|transfer-encoding|content-length|expect|te|trailer|proxy-.*|authorization|x-api-key|x-goog-api-key|__proto__)$/.test(key) || /^!|\$/.test(value.trimStart())) return;
      headers[key] = value;
    }
    for (const [name, value] of Object.entries(headers)) {
      validateHeaderName(name);
      validateHeaderValue(name, value);
    }
    return headers;
  } catch {
    return;
  }
}

export function prepare(relay: Relay, mode: Mode, selected?: Model): Plan {
  let url: URL;
  try {
    url = new URL(relay.baseUrl);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error();
  } catch {
    return { mode, origin: "", skip: "url" };
  }
  const plan: Plan = { mode, origin: url.origin };
  if (mode === "network") return plan;
  const api = relay.api || selected?.api;
  const id = selected?.id;
  const model = id && Object.hasOwn(relay.modelMap ?? {}, id) ? relay.modelMap![id] : id;
  if (mode === "model" && !model) return { ...plan, skip: "model" };
  const messages = [{ role: "user", content: "Hi" }];
  let path = "/models", field = "data";
  let auth: Record<string, string> = { authorization: `Bearer ${relay.apiKey}` };
  let payload: object;
  const base = url.pathname.replace(/\/+$/, "");
  switch (api) {
    case "openai-completions": {
      const limit = relay.compat?.maxTokensField === "max_completion_tokens" ? "max_completion_tokens" : "max_tokens";
      payload = { model, messages, [limit]: 1 };
      if (mode === "model") { path = "/chat/completions"; field = "choices"; }
      break;
    }
    case "openai-responses":
      payload = { model, input: "Hi", max_output_tokens: 16, store: false };
      if (mode === "model") { path = "/responses"; field = "output"; }
      break;
    case "anthropic-messages":
      auth = { "x-api-key": relay.apiKey, "anthropic-version": "2023-06-01" };
      payload = { model, messages, max_tokens: 1 };
      if (mode === "model") { path = "/messages"; field = "content"; }
      if (!base.endsWith("/v1")) path = `/v1${path}`;
      break;
    case "google-generative-ai": {
      auth = { "x-goog-api-key": relay.apiKey };
      payload = { contents: [{ role: "user", parts: [{ text: "Hi" }] }], generationConfig: { maxOutputTokens: 1 } };
      field = "models";
      if (mode === "model") {
        const name = model?.replace(/^models\//, "");
        if (!name || !/^[a-zA-Z0-9_-][\w.-]*$/.test(name)) return { ...plan, skip: "model" };
        path = `/models/${name}:generateContent`;
        field = "candidates";
      }
      if (!/\/v\d+(beta\d*|alpha\d*)?$/.test(base)) path = `/v1beta${path}`;
      break;
    }
    default: return { ...plan, skip: "api" };
  }
  const headers = headersFor(relay, auth);
  if (!headers) return { ...plan, skip: "credentials" };
  url.pathname = base + path;
  const body = mode === "model" ? JSON.stringify(payload) : undefined;
  return { ...plan, api, model: body ? model : undefined, request: { url, headers, body, field, api } };
}

async function network(origin: string, signal: AbortSignal, details: string[]): Promise<Outcome> {
  const url = new URL(origin);
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const https = url.protocol === "https:";
  // net.connect performs DNS lookup for hostnames and handles dual-stack fallback.
  let start = performance.now();
  function mark(stage: string) {
    const now = performance.now();
    details.push(`${stage} ${Math.round(now - start)}ms`);
    start = now;
  }
  const socket = connect({ host, port: Number(url.port || (https ? 443 : 80)) });
  if (isIP(host)) details.push(t.directIp);
  else socket.once("lookup", error => { if (!error) mark("DNS"); });
  try {
    await once(socket, "connect", { signal });
    mark("TCP");
    if (https) {
      const tls = secure({ socket, host, servername: isIP(host) ? undefined : host, rejectUnauthorized: true });
      try {
        await once(tls, "secureConnect", { signal });
        mark("TLS");
      } catch {
        return "tls";
      } finally {
        tls.destroy();
      }
    }
    return "ok";
  } finally {
    socket.destroy();
  }
}

function status(code: number, list: boolean): Outcome {
  if (code >= 200 && code < 300) return "ok";
  if (code >= 300 && code < 400) return "redirect";
  if (code === 401 || code === 403) return "denied";
  if (code === 429) return "limited";
  if (code === 408 || code === 504) return "timeout";
  if (list && [404, 405, 501].includes(code)) return "list";
  if (code === 404) return "missing";
  return code >= 500 ? "server" : "client";
}

type SendResult = { outcome: Outcome; ids?: string[] };

function validRemoteId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 512 &&
    !/[\u0000-\u001f\u007f-\u009f]/.test(value) && value === value.trim() &&
    /^[A-Za-z0-9][A-Za-z0-9._:/-]*$/.test(value);
}

function idsFrom(json: unknown, field: string, api: string): string[] | undefined {
  if (!json || typeof json !== "object" || !Array.isArray((json as Record<string, unknown>)[field])) return;
  const values = (json as Record<string, unknown>)[field] as unknown[];
  if (!values.length) return [];
  const ids = values.map(item => {
    if (!item || typeof item !== "object") return undefined;
    const value = api === "google-generative-ai"
      ? (item as Record<string, unknown>).name ?? (item as Record<string, unknown>).id
      : (item as Record<string, unknown>).id;
    if (typeof value !== "string") return undefined;
    const normalized = api === "google-generative-ai" ? value.replace(/^models\//, "") : value;
    if (api === "google-generative-ai" && !/^[A-Za-z0-9_-][\w.-]*$/.test(normalized)) return undefined;
    return normalized;
  });
  if (ids.some(id => !validRemoteId(id))) return;
  return [...new Set(ids as string[])].slice(0, 1000);
}

async function send({ url, headers, body, field, api: requestApi, discovery }: Request, signal: AbortSignal, details: string[]): Promise<SendResult> {
  // Native requests do not follow redirects. No shared pool, cookies, SDK retries or session history.
  const request = url.protocol === "https:" ? httpsRequest : httpRequest;
  const req = request(url, { headers, method: body ? "POST" : "GET", signal, agent: false, rejectUnauthorized: true });
  try {
    const res = await new Promise<import("node:http").IncomingMessage>((resolve, reject) => {
      req.on("error", reject).once("response", resolve).end(body);
    });
    details.push(`HTTP ${res.statusCode}`);
    const outcome = status(res.statusCode ?? 0, !body);
    if (outcome !== "ok") return { outcome };
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of res) {
      size += chunk.length;
      if (size > 2 * 1024 * 1024) return { outcome: "large" };
      chunks.push(chunk);
    }
    try {
      const json = JSON.parse(Buffer.concat(chunks).toString());
      if (body) {
        const items = json?.[field];
        return !json.error && json.status !== "failed" && Array.isArray(items) && items.length ? { outcome: "ok" } : { outcome: "invalid" };
      }
      if (!discovery) {
        const items = json?.[field];
        return !json.error && json.status !== "failed" && Array.isArray(items) ? { outcome: "ok" } : { outcome: "invalid" };
      }
      const ids = idsFrom(json, field, requestApi ?? '');
      return !json.error && json.status !== "failed" && ids ? { outcome: "ok", ids } : { outcome: "invalid" };
    } catch {
      return { outcome: "invalid" };
    }
  } finally {
    req.destroy();
  }
}

export async function discoverModels(relay: Relay, timeoutMs = 10000): Promise<Discovery> {
  const details: string[] = [];
  const plan = prepare(relay, "auth");
  if (plan.skip) return { outcome: plan.skip, models: [], details };
  const signal = AbortSignal.timeout(Number.isSafeInteger(timeoutMs) && timeoutMs > 0 ? Math.min(timeoutMs, 120000) : 10000);
  try {
    const result = await send({ ...plan.request!, discovery: true }, signal, details);
    return { outcome: signal.aborted ? "timeout" : result.outcome,
      models: result.ids?.map(id => ({ id, api: plan.api! })) ?? [], details };
  } catch (error) {
    return { outcome: signal.aborted ? "timeout" : classify(error), models: [], details };
  }
}

function classify(error: unknown): Outcome {
  const code = (error as NodeJS.ErrnoException)?.code ?? "";
  if (/^(ENOTFOUND|EAI_|ENODATA)/.test(code)) return "dns";
  if (code === "ETIMEDOUT") return "timeout";
  if (/^(ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|ECONNRESET)/.test(code)) return "tcp";
  if (/CERT|TLS|SSL|SELF_SIGNED|ISSUER/.test(code)) return "tls";
  return "transport";
}

export async function probe(plan: Plan, timeoutMs = 10000, details: string[] = []): Promise<Result> {
  const start = performance.now();
  const signal = AbortSignal.timeout(Number.isSafeInteger(timeoutMs) && timeoutMs > 0 ? Math.min(timeoutMs, 120000) : 10000);
  let outcome: Outcome;
  try {
    outcome = plan.skip ?? (plan.request ? (await send(plan.request, signal, details)).outcome : await network(plan.origin, signal, details));
  } catch (error) {
    outcome = classify(error);
  }
  return { mode: plan.mode, outcome: signal.aborted ? "timeout" : outcome, ms: Math.round(performance.now() - start), at: Date.now() };
}
