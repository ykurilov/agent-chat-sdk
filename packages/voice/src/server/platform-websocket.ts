import type { UpstreamSocket } from "./soniox-session";

/** Встроенный WebSocket есть в Node.js с версии 22; на Node 20 соединение с Soniox и ElevenLabs иначе упало бы только при первом разговоре. */
export function assertPlatformWebSocket(feature: string): void {
  if (typeof globalThis.WebSocket === "function") return;
  throw new Error(`${feature} нужен встроенный WebSocket, а он есть только в Node.js 22 и новее (сейчас ${process.version}). Обновите Node.js до 22 или выше.`);
}

export function connectWithPlatformWebSocket(url: string, headers: Record<string, string>): UpstreamSocket {
  // WebSocket платформы (undici) принимает заголовки вторым параметром; в типах браузера этого нет.
  const Socket = globalThis.WebSocket as unknown as new (url: string, options: { headers: Record<string, string> }) => UpstreamSocket;
  return new Socket(url, { headers });
}
