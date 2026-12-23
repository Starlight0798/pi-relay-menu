export type Language = 'zh-CN' | 'en';
export const defaultLanguage: Language = 'zh-CN';
let current: Language = defaultLanguage;

export function language(): Language { return current; }
export function setLanguage(value: Language = defaultLanguage) { current = value; }

// Resolve at property access so an open menu can switch without reloading modules.
// Key parity is checked by TypeScript; missing entries must not silently change language.
export function messages<T extends Record<string,string>>(zh: T, en: Record<keyof T,string>): T {
  const catalogs = { 'zh-CN': zh, en };
  return new Proxy(zh, {
    get(_target, key) { return Reflect.get(catalogs[current], key); },
  });
}

// A callback substitution keeps dollar signs and braces in user data literal.
export function fmt(template: string, ...values: (string | number)[]): string {
  return template.replace(/\{(\d+)\}/g, (_, index) => String(values[Number(index)]));
}
