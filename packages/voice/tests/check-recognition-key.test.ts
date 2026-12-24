import { afterEach, describe, expect, it } from "vitest";
import { checkRecognitionKey } from "../src/server";
import type { RecognitionConfig } from "../src/server";
import { openAiStream, startFakeService } from "./support/fake-recognition-service";
import type { ServiceBehaviour } from "./support/fake-recognition-service";

const running: Array<{ stop(): Promise<void> }> = [];
afterEach(async () => {
  await Promise.all(running.splice(0).map((service) => service.stop()));
});

const apiKey = "service-secret-key-0123456789";
const configs: Record<string, (url: string) => RecognitionConfig> = {
  soniox: (url) => ({ provider: "soniox", apiKey, url: url.replace("http", "ws") }),
  elevenlabs: (url) => ({ provider: "elevenlabs", apiKey, url }),
  scribe: (url) => ({ provider: "elevenlabs", apiKey, url, model: "scribe_v2" }),
  openai: (url) => ({ provider: "openai-compatible", apiKey, url, model: "whisper" }),
  openaiStreaming: (url) => ({ provider: "openai-compatible", apiKey, url, model: "whisper", streaming: true }),
};

const sonioxAnswer = (code: number): ServiceBehaviour => ({
  socket: (connection) => connection.onMessage(() => connection.send({ tokens: [], error_code: code, error_message: `answer ${apiKey}` })),
});
const http = (status: number, body: unknown = {}): ServiceBehaviour => ({ http: () => ({ status, body }) });

const cases: Array<[string, keyof typeof configs, ServiceBehaviour, string]> = [
  ["Soniox: ключ принят, звука нет", "soniox", sonioxAnswer(400), "ok"],
  ["Soniox: ключ неверный", "soniox", sonioxAnswer(401), "invalid_key"],
  ["Soniox: сбой сервиса", "soniox", sonioxAnswer(503), "unavailable"],
  ["ElevenLabs: сессия началась", "elevenlabs", { socket: (connection) => connection.send({ message_type: "session_started" }) }, "ok"],
  ["ElevenLabs: ключ неверный", "elevenlabs", { socket: (connection) => connection.send({ message_type: "auth_error", error: apiKey }) }, "invalid_key"],
  ["ElevenLabs: перегружен", "elevenlabs", { socket: (connection) => connection.send({ message_type: "resource_exhausted", error: "x" }) }, "unavailable"],
  ["Scribe без потока: ключ принят, файла нет", "scribe", http(400, { detail: { type: "validation_error", code: "invalid_parameters" } }), "ok"],
  ["Scribe без потока: ключ неверный (код 400)", "scribe", http(400, { detail: { type: "authentication_error", code: "invalid_api_key" } }), "invalid_key"],
  ["Scribe без потока: сбой", "scribe", http(500), "unavailable"],
  ["OpenAI-совместимый: распознал тишину", "openai", http(200, { text: "" }), "ok"],
  ["OpenAI-совместимый: ключ неверный", "openai", http(401), "invalid_key"],
  ["OpenAI-совместимый: нет такой модели", "openai", http(404), "unavailable"],
  ["OpenAI-совместимый поток: сессия настроена", "openaiStreaming", { socket: openAiStream("") }, "ok"],
  ["OpenAI-совместимый поток: ключ неверный", "openaiStreaming", { refuseUpgrade: 401, ...http(401) }, "invalid_key"],
  ["OpenAI-совместимый поток: сбой", "openaiStreaming", { refuseUpgrade: 503, ...http(503) }, "unavailable"],
];

describe("проверка ключа распознавания", () => {
  it.each(cases)("%s", async (_name, provider, behaviour, status) => {
    const service = await startFakeService(behaviour);
    running.push(service);
    // Ответ — только итог: ни ключа, ни слов сервиса.
    expect(await checkRecognitionKey(configs[provider]!(service.httpUrl))).toEqual({ status });
  });

  it.each(Object.keys(configs))("%s: сервер молчит — «недоступен» по сроку", async (provider) => {
    const service = await startFakeService({ socket: () => {}, http: () => new Promise(() => {}) });
    running.push(service);
    expect(await checkRecognitionKey(configs[provider]!(service.httpUrl), { timeoutMs: 60 })).toEqual({ status: "unavailable" });
  });

  it("нет соединения и негодная настройка — «недоступен», без исключений", async () => {
    expect(await checkRecognitionKey(configs.openai!("http://127.0.0.1:1"))).toEqual({ status: "unavailable" });
    expect(await checkRecognitionKey(configs.elevenlabs!("http://127.0.0.1:1"))).toEqual({ status: "unavailable" });
    expect(await checkRecognitionKey(configs.openai!("не адрес"))).toEqual({ status: "unavailable" });
  });

  it.each(["<html>прокси</html>", "null", "5", ""])("Soniox: ответ не по договору (%j) — «недоступен», процесс жив", async (frame) => {
    const service = await startFakeService({ socket: (connection) => connection.onMessage(() => connection.sendRaw(frame)) });
    running.push(service);
    expect(await checkRecognitionKey(configs.soniox!(service.httpUrl), { timeoutMs: 2_000 })).toEqual({ status: "unavailable" });
  });

  it.each(Object.keys(configs))("%s: адрес с «#» — «недоступен», без исключений", async (provider) => {
    expect(await checkRecognitionKey(configs[provider]!("http://127.0.0.1:1/#hash"))).toEqual({ status: "unavailable" });
  });

  it("пустой ключ — «не подходит», сервис не зовём", async () => {
    expect(await checkRecognitionKey({ provider: "soniox", apiKey: " " })).toEqual({ status: "invalid_key" });
  });
});
