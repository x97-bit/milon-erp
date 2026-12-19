type Catalog = Readonly<Record<string, string>>;
let messages: Catalog | undefined;
let pending: Promise<void> | undefined;

export function isSoraniReady(): boolean { return messages !== undefined; }

/** The other locales never need the Sorani bundle. No runtime translation service. */
export function loadSorani(): Promise<void> {
  return pending ??= import("./sorani.messages.json").then(module => {
    messages = module.default;
  }).catch(error => {
    pending = undefined;
    throw error;
  });
}

/** Only pass UI copy, never an arbitrary field from a customer or store. */
export function sorani(source: string): string {
  if (!messages || !source) return source;
  if (Object.hasOwn(messages, source)) return messages[source];
  const key = source.replace(/\s+/g, " ").trim();
  if (key === source || !Object.hasOwn(messages, key)) return source;
  return source.slice(0, source.length - source.trimStart().length) + messages[key] + source.slice(source.trimEnd().length);
}

/** Interpolate once, after lookup. Names, phone numbers, amounts and literal $/⟦n⟧ stay opaque. */
export function soraniTemplate(parts: TemplateStringsArray, ...values: unknown[]): string {
  let key = parts[0];
  for (let i = 0; i < values.length; ++i) key += `⟦${i}⟧` + parts[i + 1];
  return sorani(key).replace(/⟦(\d+)⟧/g, (_, i) => String(values[Number(i)]));
}
