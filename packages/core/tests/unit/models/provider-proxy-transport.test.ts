import { createServer as createHttpServer } from "node:http";
import type { IncomingMessage, Server } from "node:http";
import { connect, createServer as createTcpServer } from "node:net";
import type { AddressInfo, Socket } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createOpenRouterProvider } from "../../../src";
import type { ProviderDescription } from "../../../src";

/** Живой путь через обычный прокси: настоящие HTTP CONNECT и SOCKS5 с логином и паролем в процессе теста. */

const LOGIN = "proxy-login";
const PASSWORD = "proxy-password-123";

interface ProviderHit {
  url: string;
  authorization: string | undefined;
  primaryToken: string | undefined;
}

const hits: ProviderHit[] = [];
const tunnels: string[] = [];
const servers: Array<{ close(callback?: () => void): unknown }> = [];
const sockets = new Set<Socket>();
let providerPort = 0;
let connectProxyPort = 0;
let socksProxyPort = 0;
let deadPort = 0;

const listen = (server: Server | ReturnType<typeof createTcpServer>) =>
  new Promise<number>((resolve) => server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port)));

const track = (socket: Socket) => {
  sockets.add(socket);
  socket.on("close", () => sockets.delete(socket));
  socket.on("error", () => undefined);
};

beforeAll(async () => {
  const provider = createHttpServer((request, response) => {
    hits.push({ url: request.url ?? "", authorization: request.headers.authorization, primaryToken: request.headers["x-proxy-token"] as string | undefined });
    request.resume();
    request.on("end", () => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ id: "1", model: "m", choices: [{ index: 0, message: { role: "assistant", content: "ответ провайдера" }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
    });
  });
  provider.on("connection", track);
  providerPort = await listen(provider);
  servers.push(provider);

  const connectProxy = createHttpServer((_request, response) => {
    // Прокси пересылки без туннеля здесь не нужен: всё должно идти через CONNECT.
    response.writeHead(400);
    response.end();
  });
  connectProxy.on("connection", track);
  connectProxy.on("connect", (request: IncomingMessage, client: Socket) => {
    const expected = `Basic ${Buffer.from(`${LOGIN}:${PASSWORD}`).toString("base64")}`;
    if (request.headers["proxy-authorization"] !== expected) {
      client.end("HTTP/1.1 407 Proxy Authentication Required\r\n\r\n");
      return;
    }
    tunnels.push(`connect ${request.url}`);
    const [host, port] = (request.url ?? "").split(":");
    const upstream = connect(Number(port), host!, () => {
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      upstream.pipe(client);
      client.pipe(upstream);
    });
    track(upstream);
  });
  connectProxyPort = await listen(connectProxy);
  servers.push(connectProxy);

  const socksProxy = createTcpServer((client) => {
    track(client);
    void socks5Session(client);
  });
  socksProxyPort = await listen(socksProxy);
  servers.push(socksProxy);

  const dead = createTcpServer();
  deadPort = await listen(dead);
  await new Promise((resolve) => dead.close(resolve));
});

afterAll(async () => {
  for (const socket of sockets) socket.destroy();
  await Promise.all(servers.map((server) => new Promise((resolve) => server.close(() => resolve(undefined)))));
});

/** Чтение ровно `size` байт из сокета. */
function reader(socket: Socket) {
  let buffered = Buffer.alloc(0);
  let waiting: (() => void) | undefined;
  socket.on("data", (chunk: Buffer) => {
    buffered = Buffer.concat([buffered, chunk]);
    waiting?.();
  });
  return async (size: number): Promise<Buffer> => {
    while (buffered.length < size) await new Promise<void>((resolve) => (waiting = resolve));
    const taken = buffered.subarray(0, size);
    buffered = buffered.subarray(size);
    return taken;
  };
}

/** Сервер SOCKS5 (RFC 1928) с логином и паролем (RFC 1929), только CONNECT. */
async function socks5Session(client: Socket): Promise<void> {
  const read = reader(client);
  const [, methodCount] = await read(2);
  const methods = [...(await read(methodCount!))];
  if (!methods.includes(0x02)) return void client.end(Buffer.from([0x05, 0xff]));
  client.write(Buffer.from([0x05, 0x02]));
  const [, loginLength] = await read(2);
  const login = (await read(loginLength!)).toString();
  const [passwordLength] = await read(1);
  const password = (await read(passwordLength!)).toString();
  if (login !== LOGIN || password !== PASSWORD) return void client.end(Buffer.from([0x01, 0x01]));
  client.write(Buffer.from([0x01, 0x00]));
  const [, , , addressType] = await read(4);
  let host: string;
  if (addressType === 0x01) host = [...(await read(4))].join(".");
  else if (addressType === 0x03) host = (await read((await read(1))[0]!)).toString();
  else return void client.end(Buffer.from([0x05, 0x08, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
  const port = (await read(2)).readUInt16BE(0);
  tunnels.push(`socks ${host}:${port}`);
  client.removeAllListeners("data");
  const upstream = connect(port, host, () => {
    client.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
    upstream.pipe(client);
    client.pipe(upstream);
  });
  track(upstream);
}

async function generate(provider: ProviderDescription, errors: string[]): Promise<string> {
  const model = provider.createLanguageModel("some/model", "provider-key", { logError: (line) => void errors.push(line), logInfo: () => undefined });
  const result = (await (model as unknown as { doGenerate(options: unknown): Promise<{ content: Array<{ type: string; text?: string }> }> }).doGenerate({
    prompt: [{ role: "user", content: [{ type: "text", text: "привет" }] }],
  })) as { content: Array<{ type: string; text?: string }> };
  return result.content.map((part) => part.text ?? "").join("");
}

describe("запасной путь через обычный прокси: живые HTTP CONNECT и SOCKS5", () => {
  for (const kind of ["http", "socks5"] as const) {
    it(`${kind}: основной не отвечает — запрос идёт через прокси к провайдеру, с логином и паролем`, async () => {
      hits.length = 0;
      tunnels.length = 0;
      const port = kind === "http" ? connectProxyPort : socksProxyPort;
      const provider = createOpenRouterProvider({
        baseURL: `http://127.0.0.1:${deadPort}/openrouter/api/v1`,
        headers: { "X-Proxy-Token": "primary-proxy-token-0123456789" },
        fallback: { baseURL: `http://127.0.0.1:${providerPort}/api/v1`, proxy: `${kind}://${LOGIN}:${PASSWORD}@127.0.0.1:${port}` },
      });
      const errors: string[] = [];
      expect(await generate(provider, errors)).toBe("ответ провайдера");
      expect(tunnels).toEqual([`${kind === "http" ? "connect" : "socks"} 127.0.0.1:${providerPort}`]);
      expect(hits).toEqual([{ url: "/api/v1/chat/completions", authorization: "Bearer provider-key", primaryToken: undefined }]);
      expect(errors).toHaveLength(1);
      expect(errors[0]).toMatch(/ECONNREFUSED/);
      expect(errors.join("\n")).not.toMatch(new RegExp(`${LOGIN}|${PASSWORD}`));
    });

    it(`${kind}: неверный пароль прокси — ошибка без пароля в тексте`, async () => {
      const port = kind === "http" ? connectProxyPort : socksProxyPort;
      const wrong = "wrong-password-456";
      const provider = createOpenRouterProvider({
        baseURL: `http://127.0.0.1:${deadPort}/v1`,
        fallback: { baseURL: `http://127.0.0.1:${providerPort}/api/v1`, proxy: `${kind}://${LOGIN}:${wrong}@127.0.0.1:${port}` },
      });
      const failure = await generate(provider, []).then(
        () => undefined,
        (error: unknown) => error,
      );
      expect(failure).toBeInstanceOf(Error);
      const text = JSON.stringify(failure, Object.getOwnPropertyNames(failure)) + String((failure as Error).cause ?? "");
      expect(text).not.toContain(wrong);
    });
  }
});
