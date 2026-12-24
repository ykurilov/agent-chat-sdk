/** Адрес внутри API сервиса: лишний хвост базового адреса срезается, его параметры остаются. */
export function serviceAddress(base: string, input: { redundantTail: RegExp; path: string; websocket?: boolean; query?: Record<string, string> }): string {
  const url = new URL(base);
  url.pathname = url.pathname.replace(/\/+$/, "").replace(input.redundantTail, "") + input.path;
  if (input.websocket) url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  for (const [name, value] of Object.entries(input.query ?? {})) url.searchParams.set(name, value);
  return url.toString();
}

/** Заголовки приложения и ключ сервиса. Ключ главнее; формат тела `fetch` проставляет сам. */
export function serviceHeaders(own: Record<string, string> | undefined, key: Record<string, string>): Record<string, string> {
  const headers = new Headers(own);
  headers.delete("content-type");
  headers.delete("content-length");
  for (const [name, value] of Object.entries(key)) headers.set(name, value);
  return Object.fromEntries(headers);
}
