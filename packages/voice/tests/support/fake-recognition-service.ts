import { createServer } from "node:http";
import type { IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocketServer } from "ws";
import type { WebSocket as ServerSocket } from "ws";

export interface ReceivedRequest {
  method: string;
  path: string;
  headers: IncomingHttpHeaders;
  body: Buffer;
  /** Поля и файл multipart-запроса. */
  form(): Promise<FormData>;
}

export interface ServiceBehaviour {
  http?(request: ReceivedRequest): { status: number; body: unknown } | Promise<{ status: number; body: unknown }>;
  /** Соединение поднято. Что ушло сервису — в `received` соединения. */
  socket?(connection: ServiceConnection): void;
  /** Отказ в подъёме WebSocket этим кодом. */
  refuseUpgrade?: number;
}

export interface ServiceConnection {
  path: string;
  query: URLSearchParams;
  headers: IncomingHttpHeaders;
  received: Array<Record<string, unknown> | string | Buffer>;
  onMessage(handler: (message: Record<string, unknown>) => void): void;
  send(message: unknown): void;
  /** Кадр как есть, без JSON. */
  sendRaw(text: string): void;
  close(code?: number): void;
}

/** Поддельный сервис распознавания: настоящий HTTP и WebSocket на своём порту. */
export async function startFakeService(behaviour: ServiceBehaviour) {
  const requests: ReceivedRequest[] = [];
  const connections: ServiceConnection[] = [];
  const server = createServer(async (incoming, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of incoming) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks);
    const request: ReceivedRequest = {
      method: incoming.method ?? "",
      path: incoming.url ?? "",
      headers: incoming.headers,
      body,
      form: () => new Response(new Uint8Array(body), { headers: { "content-type": incoming.headers["content-type"] ?? "" } }).formData(),
    };
    requests.push(request);
    const answer = (await behaviour.http?.(request)) ?? { status: 404, body: {} };
    response.writeHead(answer.status, { "content-type": "application/json" });
    response.end(JSON.stringify(answer.body));
  });
  const sockets = new WebSocketServer({ noServer: true });
  server.on("upgrade", (request, socket, head) => {
    if (behaviour.refuseUpgrade || !behaviour.socket) {
      socket.end(`HTTP/1.1 ${behaviour.refuseUpgrade ?? 404} Refused\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`);
      return;
    }
    sockets.handleUpgrade(request, socket, head, (client: ServerSocket) => {
      const url = new URL(request.url ?? "/", "http://service.test");
      const handlers: Array<(message: Record<string, unknown>) => void> = [];
      const connection: ServiceConnection = {
        path: url.pathname,
        query: url.searchParams,
        headers: request.headers,
        received: [],
        onMessage: (handler) => handlers.push(handler),
        send: (message) => client.send(JSON.stringify(message)),
        sendRaw: (text) => client.send(text),
        close: (code) => client.close(code),
      };
      client.on("message", (data, isBinary) => {
        if (isBinary) return void connection.received.push(data as Buffer);
        const text = String(data);
        if (!text.startsWith("{")) return void connection.received.push(text);
        const message = JSON.parse(text) as Record<string, unknown>;
        connection.received.push(message);
        for (const handler of handlers) handler(message);
      });
      connections.push(connection);
      behaviour.socket!(connection);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    httpUrl: `http://127.0.0.1:${port}`,
    wsUrl: `ws://127.0.0.1:${port}`,
    requests,
    connections,
    async stop() {
      for (const client of sockets.clients) client.terminate();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

/** Поток ElevenLabs: начало сессии, предварительные слова на звук, закреплённые — на `commit`. */
export function elevenLabsStream(text: string) {
  return (connection: ServiceConnection) => {
    connection.send({ message_type: "session_started", session_id: "s1", config: {} });
    connection.onMessage((message) => {
      if (message.message_type !== "input_audio_chunk") return;
      if (message.commit) connection.send({ message_type: "committed_transcript", text });
      else connection.send({ message_type: "partial_transcript", text: text.slice(0, 6) });
    });
  };
}

/** Поток OpenAI: настройка сессии, слова по кускам, итог после `commit`. */
export function openAiStream(text: string) {
  return (connection: ServiceConnection) => {
    connection.send({ type: "session.created" });
    connection.onMessage((message) => {
      if (message.type === "session.update") connection.send({ type: "session.updated" });
      if (message.type === "input_audio_buffer.append") {
        connection.send({ type: "conversation.item.input_audio_transcription.delta", item_id: "i1", delta: text.slice(0, 6) });
      }
      if (message.type === "input_audio_buffer.commit") {
        connection.send({ type: "input_audio_buffer.committed", item_id: "i1" });
        connection.send({ type: "conversation.item.input_audio_transcription.completed", item_id: "i1", transcript: text });
      }
    });
  };
}
