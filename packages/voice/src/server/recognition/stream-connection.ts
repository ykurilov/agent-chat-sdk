import type { UpstreamSocket } from "../soniox-session";
import type { ServiceProblem } from "./recognition-driver";

export type ConnectSocket = (url: string, headers: Record<string, string>) => UpstreamSocket;

/** Соединение с потоковым сервисом: сообщения JSON в обе стороны, закрытие и обрыв — одно событие. */
export function openStreamConnection(input: {
  connect: ConnectSocket;
  url: string;
  headers: Record<string, string>;
  onOpen?(): void;
  onMessage(message: Record<string, unknown>): void;
  onClosed(problem: ServiceProblem): void;
}) {
  let closed = false;
  const lost = (reason: string) => {
    if (closed) return;
    closed = true;
    input.onClosed({ reason });
  };
  const socket = input.connect(input.url, input.headers);
  socket.addEventListener("open", () => {
    if (!closed) input.onOpen?.();
  });
  socket.addEventListener("message", ((event: { data: unknown }) => {
    if (closed || typeof event.data !== "string") return;
    let message: unknown;
    try {
      message = JSON.parse(event.data);
    } catch {
      return;
    }
    if (typeof message === "object" && message !== null) input.onMessage(message as Record<string, unknown>);
  }) as (event: never) => void);
  socket.addEventListener("error", () => lost("ошибка соединения"));
  socket.addEventListener("close", ((event: { code?: number }) => lost(`соединение закрыто (код ${event.code ?? "?"})`)) as (event: never) => void);

  return {
    send(message: object) {
      if (!closed && socket.readyState === 1) socket.send(JSON.stringify(message));
    },
    close() {
      closed = true;
      socket.close();
    },
  };
}

export type StreamConnection = ReturnType<typeof openStreamConnection>;
