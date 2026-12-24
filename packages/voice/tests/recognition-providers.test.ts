import type { RecordExternalUsageInput } from "@ykurilov/agent-chat-core";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createVoiceInput } from "../src/index";
import { createVoiceRelay, RELAY_CLOSE } from "../src/server";
import type { RecognitionConfig, RelayClientSocket, VoiceRelayOptions, VoiceSpending } from "../src/server";
import { bytesOf, webmPacket, webmStart } from "./support/build-recordings";
import { elevenLabsStream, openAiStream, startFakeService } from "./support/fake-recognition-service";
import type { ServiceBehaviour } from "./support/fake-recognition-service";
import { FakeUpstream } from "./support/fake-upstream";
import { createHarness, FakeWebSocket } from "./support/fakes";

const KEY = "service-secret-key-0123456789";
const PROXY_TOKEN = "proxy-secret-token-987";
const headers = { "X-Proxy-Token": PROXY_TOKEN };
const PHRASE = "Привет, мир.";

const running: Array<{ stop(): Promise<void> }> = [];
afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(running.splice(0).map((service) => service.stop()));
});

async function serviceWith(behaviour: ServiceBehaviour) {
  const service = await startFakeService(behaviour);
  running.push(service);
  return service;
}

class FakeClient implements RelayClientSocket {
  readonly sent: string[] = [];
  closedWith: number | undefined;
  send(data: string) {
    this.sent.push(data);
  }
  close(code: number) {
    this.closedWith = code;
  }
  get messages() {
    return this.sent.map((text) => JSON.parse(text) as Record<string, unknown>);
  }
  get tokens() {
    return this.messages.flatMap((message) => (message.tokens as Array<{ text: string; is_final: boolean }> | undefined) ?? []);
  }
  get finalText() {
    return this.tokens.filter((token) => token.is_final && token.text !== "<fin>").map((token) => token.text).join("");
  }
  get finalized() {
    return this.tokens.some((token) => token.text === "<fin>");
  }
}

const browserHello = { audio_format: "auto", language_hints: ["ru"], can_send_pcm: true, can_wait_text: true };
const oldBrowserHello = { audio_format: "auto", language_hints: ["ru"] };
const WEBM = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3]);

async function dictation(options: Partial<VoiceRelayOptions>, hello: unknown = browserHello) {
  const logged: string[] = [];
  const relay = createVoiceRelay({ resolveUser: async () => ({ id: "anna" }), env: {}, logError: (message) => logged.push(message), ...options });
  const access = await relay.authorize(new Request("http://app.test/api/voice/stream?chat=chat-42"));
  if (!("user" in access)) throw new Error("ожидали допуск");
  const client = new FakeClient();
  const connection = relay.accept(client, access.user, access.chatId);
  connection.receive(JSON.stringify(hello));
  return { relay, logged, client, connection, access };
}

async function ready(options: Partial<VoiceRelayOptions>, hello?: unknown) {
  const setup = await dictation(options, hello);
  await vi.waitFor(() => expect(setup.client.messages[0]).toMatchObject({ ready: true }));
  return setup;
}

const finalize = JSON.stringify({ type: "finalize" });

function journal() {
  const recorded: RecordExternalUsageInput[] = [];
  const service: VoiceSpending["service"] = {
    async assertOwnChat() {},
    async assertWithinLimit() {},
    async recordUsage(input) {
      recorded.push(input);
    },
  };
  return { recorded, spending: { service, recognitionUsdPerHour: 0.36 } };
}

describe("настройка recognition", () => {
  it("Soniox из настройки: свой адрес, ключ, модель и заголовки; путь звука прежний", async () => {
    FakeUpstream.instances = [];
    const { client, connection } = await dictation({
      recognition: { provider: "soniox", apiKey: KEY, model: "stt-custom", url: "wss://proxy.test/soniox", headers },
      connectUpstream: (url, sent) => new FakeUpstream(url, sent) as never,
    });
    const upstream = FakeUpstream.instances[0]!;
    upstream.open();
    expect(upstream.url).toBe("wss://proxy.test/soniox");
    expect(upstream.headers).toEqual(headers);
    expect(upstream.messages[0]).toMatchObject({ api_key: KEY, model: "stt-custom", audio_format: "auto", language_hints: ["ru"] });
    expect(client.messages).toEqual([{ ready: true, max_session_seconds: 300 }]);
    connection.closed();
  });

  it("функция зовётся на каждое соединение с человеком и запросом; настройки меняются без перезапуска", async () => {
    FakeUpstream.instances = [];
    const keys = ["first-key-000", "second-key-000"];
    const recognition = vi.fn(async ({ user }: { user: { id: string }; request: Request }): Promise<RecognitionConfig> => {
      expect(user.id).toBe("anna");
      return { provider: "soniox", apiKey: keys.shift()! };
    });
    const shared = { id: "anna" };
    const relay = createVoiceRelay({ resolveUser: async () => shared, recognition, env: {}, logError: () => {}, connectUpstream: (url, sent) => new FakeUpstream(url, sent) as never });
    const request = new Request("http://app.test/api/voice/stream");
    const first = await relay.authorize(request);
    const second = await relay.authorize(request);
    if (!("user" in first) || !("user" in second)) throw new Error("ожидали допуск");
    expect(JSON.stringify(first)).not.toContain("first-key");
    // Принимаем в обратном порядке: настройки не должны перепутаться, хотя человек один и тот же объект.
    for (const access of [second, first]) {
      relay.accept(new FakeClient(), access.user, access.chatId).receive(JSON.stringify(oldBrowserHello));
      FakeUpstream.instances.at(-1)!.open();
    }
    expect(FakeUpstream.instances.map((upstream) => upstream.messages[0]!.api_key)).toEqual(["second-key-000", "first-key-000"]);
    expect(recognition).toHaveBeenCalledTimes(2);
    expect(recognition.mock.calls[0]![0].request).toBe(request);
  });

  it.each([
    ["настроек нет", async () => null],
    ["функция упала", async () => { throw new Error(`база недоступна ${KEY}`); }],
    ["негодная настройка", async () => ({ provider: "openai-compatible", apiKey: KEY, url: `не адрес ${KEY}`, model: "m" }) as const],
    ["заголовок с переводом строки", async () => ({ provider: "soniox", apiKey: KEY, headers: { "X-Token": `${KEY}\n` } }) as const],
  ])("%s — «сервис недоступен», причина в журнале без ключа", async (_name, recognition) => {
    const logged: string[] = [];
    const relay = createVoiceRelay({ resolveUser: async () => ({ id: "anna" }), recognition, env: { SONIOX_API_KEY: "old" }, logError: (message) => logged.push(message) });
    const access = await relay.authorize(new Request("http://app.test/api/voice/stream"));
    expect("refusal" in access && access.refusal.status).toBe(503);
    expect("refusal" in access && access.closeCode).toBe(RELAY_CLOSE.upstream);
    expect(logged).toHaveLength(1);
    expect(logged.join()).not.toContain(KEY);
  });

  it("негодная постоянная настройка — ошибка при создании, без ключа в тексте", () => {
    const create = (recognition: unknown) => () => createVoiceRelay({ resolveUser: async () => null, recognition: recognition as never });
    expect(create({ provider: "whisper", apiKey: KEY })).toThrow(/provider/);
    expect(create({ provider: "elevenlabs", apiKey: "" })).toThrow(/apiKey/);
    expect(create({ provider: "openai-compatible", apiKey: KEY, model: "m" })).toThrow(/url/);
    expect(create({ provider: "openai-compatible", apiKey: KEY, url: "https://a.test" })).toThrow(/model/);
    expect(create({ provider: "soniox", apiKey: KEY, usdPerHour: -1 })).toThrow(/usdPerHour/);
    expect(create({ provider: "soniox", apiKey: KEY, url: `ftp://${KEY}` })).toThrow(expect.objectContaining({ message: expect.not.stringContaining(KEY) }));
  });
});

describe("ElevenLabs", () => {
  it("поток: сервер просит у браузера PCM, слова приходят по ходу, итог — после «стоп»", async () => {
    const service = await serviceWith({ socket: elevenLabsStream(PHRASE) });
    const { client, connection } = await ready({ recognition: { provider: "elevenlabs", apiKey: KEY, url: `${service.httpUrl}/eleven`, headers } });
    expect(client.messages[0]).toMatchObject({ ready: true, audio_format: "pcm_s16le", sample_rate: 16_000, num_channels: 1, finalize_timeout_ms: expect.any(Number) });
    const upstream = service.connections[0]!;
    expect(upstream.path).toBe("/eleven/v1/speech-to-text/realtime");
    expect(Object.fromEntries(upstream.query)).toMatchObject({ model_id: "scribe_v2_realtime", audio_format: "pcm_16000", language_code: "ru" });
    expect(upstream.headers).toMatchObject({ "xi-api-key": KEY, "x-proxy-token": PROXY_TOKEN });

    connection.receive(new Uint8Array([1, 0, 2, 0]));
    await vi.waitFor(() => expect(client.tokens).toEqual([{ text: "Привет", is_final: false }]));
    expect(upstream.received[0]).toEqual({ message_type: "input_audio_chunk", audio_base_64: Buffer.from([1, 0, 2, 0]).toString("base64"), commit: false, sample_rate: 16_000 });
    connection.receive(finalize);
    await vi.waitFor(() => expect(client.finalized).toBe(true));
    expect(client.finalText).toBe(PHRASE);
    connection.closed();
  });

  it("сервис сам закрепил кусок посреди речи — куски склеены через пробел", async () => {
    const service = await serviceWith({
      socket(connection) {
        connection.send({ message_type: "session_started" });
        connection.onMessage((message) => connection.send({ message_type: "committed_transcript", text: message.commit ? "Вторая." : "Первая." }));
      },
    });
    const { client, connection } = await ready({ recognition: { provider: "elevenlabs", apiKey: KEY, url: service.httpUrl } });
    connection.receive(new Uint8Array(4));
    await vi.waitFor(() => expect(client.finalText).toBe("Первая."));
    connection.receive(finalize);
    await vi.waitFor(() => expect(client.finalized).toBe(true));
    expect(client.finalText).toBe("Первая. Вторая.");
    connection.closed();
  });

  it("закреплять почти нечего (commit_throttled) — диктовка заканчивается тем, что есть, без ошибки", async () => {
    const service = await serviceWith({
      socket(connection) {
        connection.send({ message_type: "session_started" });
        connection.onMessage((message) => {
          if (!message.commit) return connection.send({ message_type: "partial_transcript", text: "Да" });
          connection.send({ message_type: "commit_throttled", error: "too short" });
          connection.close(1000);
        });
      },
    });
    const { client, connection } = await ready({ recognition: { provider: "elevenlabs", apiKey: KEY, url: service.httpUrl } });
    connection.receive(new Uint8Array(4));
    await vi.waitFor(() => expect(client.tokens).toHaveLength(1));
    connection.receive(finalize);
    await vi.waitFor(() => expect(client.closedWith).toBe(RELAY_CLOSE.normal));
    expect(client.finalText).toBe("Да");
    expect(client.finalized).toBe(true);
  });

  it("неверный ключ — 4502; ключ и заголовки не видны ни браузеру, ни журналу", async () => {
    const service = await serviceWith({
      socket(connection) {
        connection.send({ message_type: "auth_error", error: `bad ${KEY} ${PROXY_TOKEN}` });
        connection.close(1000);
      },
    });
    const { client, logged } = await dictation({ recognition: { provider: "elevenlabs", apiKey: KEY, url: service.httpUrl, headers } });
    await vi.waitFor(() => expect(client.closedWith).toBe(RELAY_CLOSE.upstream));
    expect(logged.join()).toContain("auth_error");
    expect(client.sent.join() + logged.join()).not.toMatch(new RegExp(`${KEY}|${PROXY_TOKEN}`));
  });

  it("старый клиент не умеет PCM — запись целиком на обычный адрес Scribe, текст после «стоп»", async () => {
    const service = await serviceWith({ http: () => ({ status: 200, body: { text: PHRASE } }) });
    const { client, connection } = await ready({ recognition: { provider: "elevenlabs", apiKey: KEY, url: service.httpUrl } }, oldBrowserHello);
    expect(client.messages[0]).not.toHaveProperty("audio_format");
    connection.receive(WEBM);
    connection.receive(finalize);
    await vi.waitFor(() => expect(client.finalText).toBe(PHRASE));
    const request = service.requests[0]!;
    expect(request.path).toBe("/v1/speech-to-text");
    expect(request.headers["xi-api-key"]).toBe(KEY);
    const form = await request.form();
    expect(form.get("model_id")).toBe("scribe_v2");
    expect(form.get("language_code")).toBe("ru");
    expect(new Uint8Array(await (form.get("file") as File).arrayBuffer())).toEqual(WEBM);
    connection.closed();
  });
});

describe("OpenAI-совместимый сервис", () => {
  const config = (url: string, extra: object = {}): RecognitionConfig => ({ provider: "openai-compatible", apiKey: KEY, url, model: "whisper-large-v3", headers, ...extra });

  it("только готовая запись: до «стоп» запросов нет, после — один файл и текст", async () => {
    const service = await serviceWith({ http: () => ({ status: 200, body: { text: ` ${PHRASE} ` } }) });
    const { client, connection } = await ready({ recognition: config(`${service.httpUrl}/openai/v1/`) });
    expect(client.messages[0]).toEqual({ ready: true, max_session_seconds: 300, finalize_timeout_ms: expect.any(Number) });
    connection.receive(WEBM);
    connection.receive(new Uint8Array([4, 5]));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(service.requests).toHaveLength(0);
    connection.receive(finalize);
    await vi.waitFor(() => expect(client.finalized).toBe(true));
    expect(client.finalText).toBe(PHRASE);
    const request = service.requests[0]!;
    expect(request.path).toBe("/openai/v1/audio/transcriptions");
    expect(request.headers).toMatchObject({ authorization: `Bearer ${KEY}`, "x-proxy-token": PROXY_TOKEN });
    const form = await request.form();
    expect([form.get("model"), form.get("language"), form.get("response_format")]).toEqual(["whisper-large-v3", "ru", "verbose_json"]);
    const file = form.get("file") as File;
    expect(file.name).toBe("audio.webm");
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(new Uint8Array([...WEBM, 4, 5]));
    connection.closed();
  });

  it("сырой PCM клиента уходит файлом WAV", async () => {
    const service = await serviceWith({ http: () => ({ status: 200, body: { text: PHRASE } }) });
    const { client, connection } = await ready({ recognition: config(service.httpUrl) }, { audio_format: "pcm_s16le", sample_rate: 16_000, num_channels: 1, can_wait_text: true });
    connection.receive(new Uint8Array([1, 0, 2, 0]));
    connection.receive(finalize);
    await vi.waitFor(() => expect(client.finalized).toBe(true));
    const file = Buffer.from(await ((await service.requests[0]!.form()).get("file") as File).arrayBuffer());
    expect(file.subarray(0, 4).toString()).toBe("RIFF");
    expect(file.readUInt32LE(24)).toBe(16_000);
    expect([...file.subarray(44)]).toEqual([1, 0, 2, 0]);
    connection.closed();
  });

  it("«конец звука» без «закрепи»: текст, «finished» и обычное закрытие", async () => {
    const service = await serviceWith({ http: () => ({ status: 200, body: { text: PHRASE } }) });
    const { client, connection } = await ready({ recognition: config(service.httpUrl) });
    connection.receive(WEBM);
    connection.receive("");
    await vi.waitFor(() => expect(client.closedWith).toBe(RELAY_CLOSE.normal));
    expect(client.finalText).toBe(PHRASE);
    expect(client.messages.at(-1)).toMatchObject({ finished: true });
  });

  it("звука не было — сервис не зовём, диктовка просто заканчивается", async () => {
    const service = await serviceWith({ http: () => ({ status: 200, body: { text: PHRASE } }) });
    const { client, connection } = await ready({ recognition: config(service.httpUrl) });
    connection.receive(finalize);
    await vi.waitFor(() => expect(client.finalized).toBe(true));
    expect(client.finalText).toBe("");
    expect(service.requests).toHaveLength(0);
    connection.closed();
  });

  it("сервис ответил ошибкой — 4502, в журнале код без ключа", async () => {
    const service = await serviceWith({ http: () => ({ status: 401, body: { error: { code: "invalid_api_key", message: `bad ${KEY}` } } }) });
    const { client, connection, logged } = await ready({ recognition: config(service.httpUrl) });
    connection.receive(WEBM);
    connection.receive(finalize);
    await vi.waitFor(() => expect(client.closedWith).toBe(RELAY_CLOSE.upstream));
    expect(logged.join()).toContain("401");
    expect(client.sent.join() + logged.join()).not.toMatch(new RegExp(`${KEY}|${PROXY_TOKEN}`));
  });

  it("предел записи вышел — накопленное всё равно распознаётся, затем 4408", async () => {
    const service = await serviceWith({ http: () => ({ status: 200, body: { text: PHRASE } }) });
    const { client, connection } = await ready({ recognition: config(service.httpUrl), maxSessionSeconds: 0.05 });
    connection.receive(WEBM);
    await vi.waitFor(() => expect(client.closedWith).toBe(RELAY_CLOSE.timeLimit));
    expect(client.finalText).toBe(PHRASE);
  });

  it("пока слов нет, браузеру уходит безобидное сообщение: иначе nginx закрыл бы молчащее соединение", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const service = await serviceWith({ http: () => ({ status: 200, body: { text: PHRASE } }) });
    const { client, connection } = await dictation({ recognition: config(service.httpUrl) });
    expect(client.messages).toHaveLength(1);
    vi.advanceTimersByTime(45_000);
    expect(client.messages.slice(1)).toEqual([{ type: "keepalive" }, { type: "keepalive" }]);
    connection.closed();
    vi.advanceTimersByTime(45_000);
    expect(client.messages).toHaveLength(3);
  });

  it("браузер закрылся, не дождавшись текста: запись уже ушла сервису — расход записан", async () => {
    const { recorded, spending } = journal();
    const service = await serviceWith({ http: () => new Promise(() => {}) });
    const { connection, logged } = await ready({ recognition: config(service.httpUrl), spending });
    connection.receive(WEBM);
    connection.receive(finalize);
    await vi.waitFor(() => expect(service.requests).toHaveLength(1));
    connection.closed();
    expect(recorded).toHaveLength(1);
    expect(logged).toEqual([]);
  });

  it("чистка текста работает и для готовой записи", async () => {
    const service = await serviceWith({ http: () => ({ status: 200, body: { text: "ну привет мир" } }) });
    const { client, connection } = await ready({ recognition: config(service.httpUrl), polish: { clean: async () => "Привет мир." } });
    connection.receive(WEBM);
    connection.receive(finalize);
    await vi.waitFor(() => expect(client.messages.at(-1)).toEqual({ polished: { text: "Привет мир." } }));
    connection.closed();
  });

  it("streaming: настройка сессии, PCM 24 кГц, слова по ходу и итог после «стоп»", async () => {
    const service = await serviceWith({ socket: openAiStream(PHRASE) });
    const { client, connection } = await ready({ recognition: config(`${service.httpUrl}/v1`, { streaming: true, model: "gpt-live-transcribe" }) });
    expect(client.messages[0]).toMatchObject({ audio_format: "pcm_s16le", sample_rate: 24_000 });
    const upstream = service.connections[0]!;
    expect(upstream.path).toBe("/v1/realtime");
    expect(upstream.query.get("intent")).toBe("transcription");
    expect(upstream.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(upstream.received[0]).toEqual({
      type: "session.update",
      session: {
        type: "transcription",
        audio: { input: { format: { type: "audio/pcm", rate: 24_000 }, transcription: { model: "gpt-live-transcribe", languages: ["ru"] }, turn_detection: null } },
      },
    });
    connection.receive(new Uint8Array([1, 0]));
    await vi.waitFor(() => expect(client.tokens).toEqual([{ text: "Привет", is_final: false }]));
    connection.receive(finalize);
    await vi.waitFor(() => expect(client.finalized).toBe(true));
    expect(client.finalText).toBe(PHRASE);
    connection.closed();
  });

  it("streaming: PCM клиента с другой частотой и двумя каналами приводится к нужному виду", async () => {
    const service = await serviceWith({ socket: openAiStream(PHRASE) });
    const { connection } = await ready({ recognition: config(service.httpUrl, { streaming: true }) }, { audio_format: "pcm_s16le", sample_rate: 48_000, num_channels: 2 });
    const stereo = new Int16Array(960).map((_, index) => (index % 2 ? 300 : 100));
    // Кусок режется посреди отсчёта: байты не должны съехать.
    connection.receive(new Uint8Array(stereo.buffer, 0, 1001));
    connection.receive(new Uint8Array(stereo.buffer, 1001));
    await vi.waitFor(() => expect(service.connections[0]!.received).toHaveLength(3));
    const audio = Buffer.concat(service.connections[0]!.received.slice(1).map((message) => Buffer.from((message as { audio: string }).audio, "base64")));
    const samples = new Int16Array(new Uint8Array(audio).buffer);
    expect(Math.abs(samples.length - 240)).toBeLessThanOrEqual(1);
    expect(samples.every((sample) => sample === 200)).toBe(true);
    connection.closed();
  });
});

describe("расход на звук у любого сервиса", () => {
  const recording = (url: string, extra: object = {}): RecognitionConfig => ({ provider: "openai-compatible", apiKey: KEY, url, model: "whisper-large-v3", ...extra });

  it("цена из настроек сервиса главнее общей; секунды — до «стоп», ожидание ответа не платное", async () => {
    let clock = 0;
    const { recorded, spending } = journal();
    const service = await serviceWith({
      http: () => {
        clock += 20_000;
        return { status: 200, body: { text: PHRASE } };
      },
    });
    const { client, connection } = await ready({ recognition: recording(service.httpUrl, { usdPerHour: 3.6 }), spending, now: () => clock });
    connection.receive(WEBM);
    clock += 9_400;
    connection.receive(finalize);
    await vi.waitFor(() => expect(client.finalized).toBe(true));
    connection.closed();
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({ ownerId: "anna", chatId: "chat-42", source: "voice_input", providerId: "openai-compatible", modelId: "whisper-large-v3", inputTokens: 10 });
    expect(recorded[0]!.cost).toBeCloseTo(0.01, 10);
  });

  it("у сервиса нет своей цены — общая", async () => {
    const { recorded, spending } = journal();
    const service = await serviceWith({ socket: elevenLabsStream(PHRASE) });
    const { connection } = await ready({ recognition: { provider: "elevenlabs", apiKey: KEY, url: service.httpUrl }, spending });
    connection.receive(new Uint8Array(4));
    connection.closed();
    expect(recorded[0]).toMatchObject({ providerId: "elevenlabs", modelId: "scribe_v2_realtime", inputTokens: 1 });
    expect(recorded[0]!.cost).toBeCloseTo(0.36 / 3600, 10);
  });

  it("запись брошена до «стоп» или сервис её не принял — платить не за что", async () => {
    const { recorded, spending } = journal();
    const service = await serviceWith({ http: () => ({ status: 401, body: {} }) });
    const abandoned = await ready({ recognition: recording(service.httpUrl), spending });
    abandoned.connection.receive(WEBM);
    abandoned.connection.closed();
    const refused = await ready({ recognition: recording(service.httpUrl), spending });
    refused.connection.receive(WEBM);
    refused.connection.receive(finalize);
    await vi.waitFor(() => expect(refused.client.closedWith).toBe(RELAY_CLOSE.upstream));
    expect(recorded).toEqual([]);
  });
});

const wholeRecording = (url: string, extra: object = {}): RecognitionConfig => ({ provider: "openai-compatible", apiKey: KEY, url, model: "whisper-large-v3", ...extra });
const recognizes = (text: string): ServiceBehaviour => ({ http: () => ({ status: 200, body: { text } }) });
const pcmHello = { audio_format: "pcm_s16le", sample_rate: 16_000, num_channels: 1, can_wait_text: true };
const pcmSeconds = (seconds: number) => new Uint8Array(seconds * 32_000);
const recordingOf = (name: string) => new Uint8Array(readFileSync(new URL(`./support/recordings/${name}`, import.meta.url)));
/** Плотная запись: 3 с звука, 100 000 байт кусками по 10 000 — больше предела объёма для записи в секунду. */
function sendDenseRecording(connection: { receive(data: Uint8Array): void }) {
  const part = bytesOf(...Array.from({ length: 5 }, () => webmPacket(2_000)));
  for (let index = 0; index < 10; index++) connection.receive(index === 0 ? bytesOf(webmStart(), part) : part);
}
const stoppedClock = () => 1_000_000;

describe("секунды и предел записи — по самому звуку, а не по часам", () => {
  it("PCM залит мгновенно — оплачена его настоящая длина", async () => {
    const { recorded, spending } = journal();
    const service = await serviceWith(recognizes(PHRASE));
    const { client, connection } = await ready({ recognition: wholeRecording(service.httpUrl), spending, now: stoppedClock }, pcmHello);
    for (let second = 0; second < 7; second++) connection.receive(pcmSeconds(1));
    connection.receive(finalize);
    await vi.waitFor(() => expect(client.finalized).toBe(true));
    connection.closed();
    expect(recorded.map((usage) => usage.inputTokens)).toEqual([7]);
  });

  it("PCM больше предела записи — лишнее не берём, накопленное распознано, 4408", async () => {
    const { recorded, spending } = journal();
    const service = await serviceWith(recognizes(PHRASE));
    const { client, connection } = await ready({ recognition: wholeRecording(service.httpUrl), spending, now: stoppedClock, maxSessionSeconds: 2 }, pcmHello);
    for (let part = 0; part < 7; part++) connection.receive(pcmSeconds(0.75));
    await vi.waitFor(() => expect(client.closedWith).toBe(RELAY_CLOSE.timeLimit));
    expect(client.finalText).toBe(PHRASE);
    const file = (await service.requests[0]!.form()).get("file") as File;
    expect(file.size).toBe(44 + 2 * 32_000);
    expect(recorded.map((usage) => usage.inputTokens)).toEqual([2]);
  });

  it("поток: сервису уходит не больше предела записи", async () => {
    const { recorded, spending } = journal();
    const service = await serviceWith({ socket: elevenLabsStream(PHRASE) });
    const { client, connection } = await ready({ recognition: { provider: "elevenlabs", apiKey: KEY, url: service.httpUrl }, spending, now: stoppedClock, maxSessionSeconds: 2 });
    for (let part = 0; part < 7; part++) connection.receive(pcmSeconds(0.75));
    await vi.waitFor(() => expect(client.closedWith).toBe(RELAY_CLOSE.timeLimit));
    expect(client.finalText).toBe(PHRASE);
    const sent = service.connections[0]!.received.reduce<number>((total, message) => total + Buffer.from((message as { audio_base_64: string }).audio_base_64, "base64").length, 0);
    expect(sent).toBe(2 * 32_000);
    expect(recorded.map((usage) => usage.inputTokens)).toEqual([2]);
  });

  it("Soniox: PCM тоже считается по длине и не больше предела", async () => {
    FakeUpstream.instances = [];
    const { recorded, spending } = journal();
    const { client, connection } = await dictation({ recognition: { provider: "soniox", apiKey: KEY }, spending, now: stoppedClock, maxSessionSeconds: 2, connectUpstream: (url, sent) => new FakeUpstream(url, sent) as never }, pcmHello);
    FakeUpstream.instances[0]!.open();
    connection.receive(pcmSeconds(1.5));
    expect(client.closedWith).toBeUndefined();
    connection.receive(pcmSeconds(1.5));
    expect(client.closedWith).toBe(RELAY_CLOSE.timeLimit);
    expect(recorded.map((usage) => usage.inputTokens)).toEqual([2]);
  });

  it.each(["live.webm", "whole.webm", "opus.ogg", "fragments.mp4", "whole.mp4"])("сжатая запись %s на 10 секунд залита мгновенно — оплачены 10 секунд", async (name) => {
    const { recorded, spending } = journal();
    const service = await serviceWith(recognizes(PHRASE));
    const { client, connection } = await ready({ recognition: wholeRecording(service.httpUrl), spending, now: stoppedClock });
    const bytes = recordingOf(name);
    // Режем посреди чего попало: длина считается по всей записи.
    connection.receive(bytes.slice(0, 1_001));
    connection.receive(bytes.slice(1_001));
    connection.receive(finalize);
    await vi.waitFor(() => expect(client.finalized).toBe(true));
    connection.closed();
    expect(recorded).toHaveLength(1);
    expect(recorded[0]!.inputTokens).toBeGreaterThanOrEqual(10);
    expect(recorded[0]!.inputTokens).toBeLessThanOrEqual(11);
  });

  it("сжатая запись длиннее предела — сервису не уходит, 4413", async () => {
    const { recorded, spending } = journal();
    const service = await serviceWith(recognizes(PHRASE));
    const { client, connection } = await ready({ recognition: wholeRecording(service.httpUrl), spending, now: stoppedClock, maxSessionSeconds: 2 });
    connection.receive(recordingOf("live.webm"));
    connection.receive(finalize);
    await vi.waitFor(() => expect(client.closedWith).toBe(RELAY_CLOSE.tooLong));
    expect(service.requests).toHaveLength(0);
    expect(recorded).toEqual([]);
  });

  it.each<[string, number, number]>([
    ["по обычной плотности записи браузера", 0, 13],
    ["по часам, если они насчитали больше", 20_000, 20],
  ])("незнакомая запись: длина не читается — считаем %s", async (_name, recordedMs, seconds) => {
    let clock = 0;
    const { recorded, spending } = journal();
    const service = await serviceWith(recognizes(PHRASE));
    const { client, connection } = await ready({ recognition: wholeRecording(service.httpUrl), spending, now: () => clock });
    connection.receive(new Uint8Array(75_000).fill(7));
    clock += recordedMs;
    connection.receive(finalize);
    await vi.waitFor(() => expect(client.finalized).toBe(true));
    connection.closed();
    expect(recorded.map((usage) => usage.inputTokens)).toEqual([seconds]);
  });

  it("незнакомая плотная запись: оценка по объёму больше предела — всё равно распознана, расход не больше предела", async () => {
    const { recorded, spending } = journal();
    const service = await serviceWith(recognizes(PHRASE));
    const { client, connection } = await ready({ recognition: wholeRecording(service.httpUrl), spending, now: stoppedClock, maxSessionSeconds: 120 });
    // MP3 на 115 секунд при 128 кбит/с: по оценке вышло бы 306.
    const mp3 = new Uint8Array(115 * 16_000);
    mp3.set([0xff, 0xfb]);
    for (let at = 0; at < mp3.byteLength; at += 1_000_000) connection.receive(mp3.slice(at, at + 1_000_000));
    connection.receive(finalize);
    await vi.waitFor(() => expect(client.finalized).toBe(true));
    connection.closed();
    expect(client.finalText).toBe(PHRASE);
    expect(((await service.requests[0]!.form()).get("file") as File).name).toBe("audio.mp3");
    expect(recorded.map((usage) => usage.inputTokens)).toEqual([125]);
  });

  it("незнакомая запись больше предела объёма — лишнее не берём, 4413", async () => {
    const service = await serviceWith(recognizes(PHRASE));
    const { client, connection } = await ready({ recognition: wholeRecording(service.httpUrl), maxSessionSeconds: 1 });
    connection.receive(new Uint8Array(40_000).fill(7));
    connection.receive(new Uint8Array(40_000).fill(7));
    await vi.waitFor(() => expect(client.closedWith).toBe(RELAY_CLOSE.tooLong));
    expect(client.finalText).toBe(PHRASE);
    expect(((await service.requests[0]!.form()).get("file") as File).size).toBe(40_000);
  });

  it.each<[string, object, number]>([
    ["длина в ответе Whisper", { duration: 80.2 }, 81],
    ["длина строкой", { duration: "80.2" }, 81],
    ["оплаченные секунды OpenAI", { usage: { type: "duration", seconds: 81 } }, 81],
    ["длина у ElevenLabs", { audio_duration_secs: 80.2 }, 81],
    ["сервис насчитал меньше оценки", { duration: 3 }, 10],
    ["оплата токенами, длины нет", { usage: { type: "tokens", input_tokens: 500 } }, 10],
    ["длина негодная", { duration: -5, audio_duration_secs: null }, 10],
  ])("сильно сжатая незнакомая запись, %s — берём большее", async (_name, answer, seconds) => {
    const { recorded, spending } = journal();
    const service = await serviceWith({ http: () => ({ status: 200, body: { text: PHRASE, ...answer } }) });
    const { client, connection } = await ready({ recognition: wholeRecording(service.httpUrl), spending, now: stoppedClock });
    connection.receive(new Uint8Array(60_000).fill(7));
    connection.receive(finalize);
    await vi.waitFor(() => expect(client.finalized).toBe(true));
    connection.closed();
    expect(recorded.map((usage) => usage.inputTokens)).toEqual([seconds]);
  });

  it.each<[string, string, Uint8Array, string]>([
    ["длина не читается", "whisper-large-v3", new Uint8Array(60_000).fill(7), "verbose_json"],
    ["длина прочитана", "whisper-large-v3", recordingOf("live.webm"), "json"],
    ["модель подробного ответа не знает", "gpt-transcribe", new Uint8Array(60_000).fill(7), "json"],
  ])("подробный ответ с длиной просим, только когда нужен: %s, %s", async (_name, model, bytes, format) => {
    const service = await serviceWith(recognizes(PHRASE));
    const { client, connection } = await ready({ recognition: wholeRecording(service.httpUrl, { model }) });
    connection.receive(bytes);
    connection.receive(finalize);
    await vi.waitFor(() => expect(client.finalized).toBe(true));
    connection.closed();
    expect((await service.requests[0]!.form()).getAll("response_format")).toEqual([format]);
  });

  it("запись больше предела объёма — накопленное распознано, затем 4413", async () => {
    const service = await serviceWith(recognizes(PHRASE));
    const { client, connection } = await ready({ recognition: wholeRecording(service.httpUrl), maxSessionSeconds: 1 });
    sendDenseRecording(connection);
    await vi.waitFor(() => expect(client.closedWith).toBe(RELAY_CLOSE.tooLong));
    expect(client.finalText).toBe(PHRASE);
    expect(((await service.requests[0]!.form()).get("file") as File).size).toBe(webmStart().byteLength + 40_000);
  });

  it.each<[string, unknown, (connection: { receive(data: Uint8Array): void }) => void, number]>([
    ["времени, 4408", pcmHello, (connection) => connection.receive(pcmSeconds(2)), RELAY_CLOSE.timeLimit],
    ["объёма, 4413", browserHello, sendDenseRecording, RELAY_CLOSE.tooLong],
  ])("предел %s, и тут же «стоп» — чистка доходит до браузера, потом закрываем", async (_name, hello, send, code) => {
    let answer: (text: string) => void = () => undefined;
    const clean = vi.fn(() => new Promise<string>((resolve) => (answer = resolve)));
    const service = await serviceWith(recognizes(PHRASE));
    const { client, connection } = await ready({ recognition: wholeRecording(service.httpUrl), maxSessionSeconds: 1, polish: { clean } }, hello);
    send(connection);
    connection.receive(finalize);
    await vi.waitFor(() => expect(clean).toHaveBeenCalledOnce());
    expect(client.closedWith).toBeUndefined();
    answer("Привет мир.");
    await vi.waitFor(() => expect(client.closedWith).toBe(code));
    expect(client.messages.at(-1)).toEqual({ polished: { text: "Привет мир." } });
  });
});

const pcmUnavailable = JSON.stringify({ type: "pcm_unavailable" });

describe("браузер не смог запустить сырой звук", () => {
  const elevenLabs = (url: string): RecognitionConfig => ({ provider: "elevenlabs", apiKey: KEY, url });
  const bothWays = (): ServiceBehaviour => ({ ...recognizes(PHRASE), socket: elevenLabsStream(PHRASE) });

  it("то же соединение переходит на запись целиком: допуск и лимиты второй раз не тратятся", async () => {
    const { recorded, spending } = journal();
    const resolveUser = vi.fn(async () => ({ id: "anna" }));
    const service = await serviceWith(bothWays());
    const { client, connection } = await ready({ recognition: elevenLabs(service.httpUrl), spending, resolveUser, now: stoppedClock, rateLimit: { maxSessions: 1, perSeconds: 60 }, maxConnectionsPerUser: 1 });
    expect(client.messages[0]).toHaveProperty("sample_rate");
    connection.receive(pcmUnavailable);
    await vi.waitFor(() => expect(client.messages.filter((message) => message.ready)).toHaveLength(2));
    expect(client.messages.at(-1)).not.toHaveProperty("sample_rate");
    connection.receive(recordingOf("live.webm"));
    connection.receive(finalize);
    await vi.waitFor(() => expect(client.finalized).toBe(true));
    connection.closed();
    expect(client.finalText).toBe(PHRASE);
    expect(client.closedWith).toBeUndefined();
    expect(resolveUser).toHaveBeenCalledOnce();
    // Поток звука не получил: в журнале одна запись, с моделью, которая распознала на деле.
    expect(recorded.map((usage) => usage.modelId)).toEqual(["scribe_v2"]);
  });

  it.each<[string, Array<string | Uint8Array>]>([
    ["после начала звука", [new Uint8Array(4), pcmUnavailable]],
    ["дважды", [pcmUnavailable, pcmUnavailable]],
  ])("%s — нарушение договора, 4400", async (_name, sent) => {
    const service = await serviceWith(bothWays());
    const { client, connection } = await ready({ recognition: elevenLabs(service.httpUrl) });
    for (const data of sent) connection.receive(data);
    expect(client.closedWith).toBe(RELAY_CLOSE.protocol);
  });

  it.each<[string, string, number]>([
    ["«закрепи»", finalize, RELAY_CLOSE.protocol],
    ["конца звука", "", 1000],
  ])("после %s без единого куска — новой записи не начинаем", async (_name, command, code) => {
    const service = await serviceWith(bothWays());
    const { client, connection } = await ready({ recognition: elevenLabs(service.httpUrl) });
    connection.receive(command);
    connection.receive(pcmUnavailable);
    expect(client.closedWith).toBe(code);
    expect(client.messages.filter((message) => message.ready)).toHaveLength(1);
  });

  it("после предела записи без единого куска — новой записи не начинаем", async () => {
    const service = await serviceWith(bothWays());
    const { client, connection } = await ready({ recognition: elevenLabs(service.httpUrl), maxSessionSeconds: 0.05 });
    await vi.waitFor(() => expect(client.closedWith).toBe(RELAY_CLOSE.timeLimit));
    connection.receive(pcmUnavailable);
    expect(client.messages.filter((message) => message.ready)).toHaveLength(1);
  });

  it("сырой звук и не просили — 4400", async () => {
    const service = await serviceWith(bothWays());
    const { client, connection } = await ready({ recognition: wholeRecording(service.httpUrl) });
    connection.receive(pcmUnavailable);
    expect(client.closedWith).toBe(RELAY_CLOSE.protocol);
  });
});

describe("старый клиент: ждёт текст после «стоп» три секунды, чистку — семь", () => {
  /** Клиент прошлой версии: новых полей не шлёт и не понимает. Сроки уменьшены: «стоп» 80 мс, чистка 1500 мс. */
  async function oldClient(options: Partial<VoiceRelayOptions>) {
    const harness = createHarness();
    const relay = createVoiceRelay({ resolveUser: async () => ({ id: "anna" }), env: {}, logError: () => {}, ...options });
    const session = createVoiceInput({ ...harness.options, mode: "relay", relayUrl: "wss://app.test/stream", stopTimeoutMs: 80, polishTimeoutMs: 1_500 }).start(harness.listener);
    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
    const socket = harness.socket();
    const connection = relay.accept(
      {
        send(data) {
          const { finalize_timeout_ms: _unknown, ...known } = JSON.parse(data) as Record<string, unknown>;
          socket.receive(known);
        },
        close: (code) => socket.closeFromServer(code),
      },
      { id: "anna" },
    );
    socket.send = (data) => {
      if (typeof data !== "string" || !data.includes("audio_format")) return connection.receive(data as ArrayBuffer);
      connection.receive(JSON.stringify(oldBrowserHello));
    };
    socket.open();
    await vi.waitFor(() => expect(harness.events).toEqual(["connected"]));
    return { harness, session };
  }

  const slow = (text: string): ServiceBehaviour => ({
    http: async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
      return { status: 200, body: { text } };
    },
  });

  it.each([
    ["без чистки", undefined, []],
    ["с чисткой", { clean: async () => "Привет, мир!" }, ["polished:Привет, мир!"]],
  ])("медленный сервис, %s — текст не потерян", async (_name, polish, polished) => {
    const service = await serviceWith(slow(PHRASE));
    const { harness, session } = await oldClient({ recognition: wholeRecording(service.httpUrl), ...(polish && { polish }) });
    session.stop();
    await vi.waitFor(() => expect(harness.events.at(-1)).toBe("end"), { timeout: 3_000 });
    expect(harness.texts.at(-1)).toEqual({ finalText: PHRASE, interimText: "" });
    expect(harness.events.filter((event) => event.startsWith("polished") || event.startsWith("error"))).toEqual(polished);
  });

  it("сервис не успел и за этот срок — понятный отказ 4502, а не молчаливая потеря", async () => {
    const service = await serviceWith({ http: () => new Promise(() => {}) });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { client, connection, logged } = await dictation({ recognition: wholeRecording(service.httpUrl) }, oldBrowserHello);
    connection.receive(WEBM);
    connection.receive(finalize);
    expect(client.finalized).toBe(true);
    vi.advanceTimersByTime(5_000);
    expect(client.closedWith).toBeUndefined();
    vi.advanceTimersByTime(1_500);
    expect(client.closedWith).toBe(RELAY_CLOSE.upstream);
    expect(logged).toHaveLength(1);
  });

  it("новому клиенту лишней метки нет: `<fin>` приходит вместе с текстом", async () => {
    const service = await serviceWith(slow(PHRASE));
    const { client, connection } = await ready({ recognition: wholeRecording(service.httpUrl) });
    expect(client.messages[0]).not.toHaveProperty("polish");
    connection.receive(WEBM);
    connection.receive(finalize);
    expect(client.finalized).toBe(false);
    await vi.waitFor(() => expect(client.finalized).toBe(true));
    expect(client.finalText).toBe(PHRASE);
    expect(client.messages.some((message) => "polished" in message)).toBe(false);
    connection.closed();
  });
});

describe("сбой подключения и допуск", () => {
  it.each<[string, RecognitionConfig]>([
    ["Soniox", { provider: "soniox", apiKey: KEY, url: "wss://stt.test/#part" }],
    ["ElevenLabs", { provider: "elevenlabs", apiKey: KEY, url: "https://stt.test/#" }],
    ["OpenAI-совместимый", { provider: "openai-compatible", apiKey: KEY, url: "https://stt.test/v1#part", model: "m", streaming: true }],
  ])("%s: «#» в адресе — негодная настройка", async (_name, recognition) => {
    expect(() => createVoiceRelay({ resolveUser: async () => null, recognition })).toThrow(/recognition\.url/);
  });

  it.each<[string, Partial<VoiceRelayOptions>]>([
    ["Soniox по старым полям", { apiKey: KEY, websocketUrl: "wss://stt.test/" }],
    ["Soniox", { recognition: { provider: "soniox", apiKey: KEY } }],
    ["ElevenLabs", { recognition: { provider: "elevenlabs", apiKey: KEY } }],
    ["OpenAI-совместимый", { recognition: { provider: "openai-compatible", apiKey: KEY, url: "https://stt.test/v1", model: "m", streaming: true } }],
  ])("%s: соединение бросило исключение — 4502, место человека свободно, ключа в журнале нет", async (_name, options) => {
    const connectUpstream = () => {
      throw new SyntaxError(`bad address ${KEY}`);
    };
    const relay = createVoiceRelay({ resolveUser: async () => ({ id: "anna" }), maxConnectionsPerUser: 1, env: {}, connectUpstream, logError: (message) => expect(message).not.toContain(KEY), ...options });
    for (let attempt = 0; attempt < 3; attempt++) {
      const client = new FakeClient();
      relay.accept(client, { id: "anna" }).receive(JSON.stringify(browserHello));
      expect(client.closedWith).toBe(RELAY_CLOSE.upstream);
    }
  });

  it("постоянная настройка: пробелы вокруг ключа срезаны и на деле", async () => {
    FakeUpstream.instances = [];
    const { connection } = await dictation({ recognition: { provider: "soniox", apiKey: ` ${KEY}\n` }, connectUpstream: (url, sent) => new FakeUpstream(url, sent) as never });
    FakeUpstream.instances[0]!.open();
    expect(FakeUpstream.instances[0]!.messages[0]!.api_key).toBe(KEY);
    connection.closed();
  });

  it("человек с вычисляемым id: функция настроек его не портит", async () => {
    const { recorded, spending } = journal();
    class Person {
      #name = "anna";
      get id() {
        return this.#name;
      }
    }
    const service = await serviceWith({ socket: elevenLabsStream(PHRASE) });
    const { access, connection } = await ready({ resolveUser: async () => new Person(), recognition: () => ({ provider: "elevenlabs", apiKey: KEY, url: service.httpUrl }), spending });
    expect(access.user.id).toBe("anna");
    connection.receive(new Uint8Array(4));
    connection.closed();
    expect(recorded[0]!.ownerId).toBe("anna");
  });

  it("частота превышена — функцию настроек не зовём", async () => {
    const recognition = vi.fn(() => null);
    const relay = createVoiceRelay({ resolveUser: async () => ({ id: "anna" }), recognition, rateLimit: { maxSessions: 2, perSeconds: 60 }, logError: () => {} });
    const codes: unknown[] = [];
    for (let attempt = 0; attempt < 4; attempt++) {
      const access = await relay.authorize(new Request("http://app.test/api/voice/stream"));
      codes.push("refusal" in access && access.closeCode);
    }
    expect(codes).toEqual([RELAY_CLOSE.upstream, RELAY_CLOSE.upstream, RELAY_CLOSE.rateLimited, RELAY_CLOSE.rateLimited]);
    expect(recognition).toHaveBeenCalledTimes(2);
  });

  it("из слов Soniox вычищаются секреты заголовков, а обычные значения текст не портят", async () => {
    FakeUpstream.instances = [];
    const { client, connection } = await dictation({
      apiKey: KEY,
      upstreamHeaders: { "X-Client": "assistant", "X-Proxy-Token": "tok-12345", Authorization: "Bearer abcd-9876" },
      connectUpstream: (url, sent) => new FakeUpstream(url, sent) as never,
    });
    FakeUpstream.instances[0]!.open();
    FakeUpstream.instances[0]!.receive({ tokens: [{ text: "my assistant tok-12345 abcd-9876", is_final: true }] });
    expect(client.finalText).toBe("my assistant *** ***");
    connection.closed();
  });
});

describe("сервис не ответил или не принял — расхода нет", () => {
  it("текст не пришёл вовремя", async () => {
    const { recorded, spending } = journal();
    const service = await serviceWith({ http: () => new Promise(() => {}) });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { client, connection } = await dictation({ recognition: wholeRecording(service.httpUrl), spending });
    connection.receive(WEBM);
    connection.receive(finalize);
    vi.advanceTimersByTime(60_000);
    expect(client.closedWith).toBe(RELAY_CLOSE.upstream);
    expect(recorded).toEqual([]);
  });

  it("поток отверг звук, не дав ни слова; а если слова были — расход есть", async () => {
    const { recorded, spending } = journal();
    const failing = (words: boolean): ServiceBehaviour => ({
      socket(connection) {
        connection.send({ message_type: "session_started" });
        connection.onMessage(() => {
          if (words) connection.send({ message_type: "partial_transcript", text: "Привет" });
          connection.send({ message_type: "quota_exceeded", error: "x" });
        });
      },
    });
    for (const words of [false, true]) {
      const service = await serviceWith(failing(words));
      const { client, connection } = await ready({ recognition: { provider: "elevenlabs", apiKey: KEY, url: service.httpUrl }, spending });
      connection.receive(new Uint8Array(4));
      await vi.waitFor(() => expect(client.closedWith).toBe(RELAY_CLOSE.upstream));
      expect(recorded).toHaveLength(words ? 1 : 0);
    }
  });
});

describe("ElevenLabs ставит пробел перед знаком препинания", () => {
  const spaced = "Идёт дождь , да ? Цена .5 …";
  const tidy = "Идёт дождь, да? Цена .5…";

  it("поток", async () => {
    const service = await serviceWith({ socket: elevenLabsStream(spaced) });
    const { client, connection } = await ready({ recognition: { provider: "elevenlabs", apiKey: KEY, url: service.httpUrl } });
    connection.receive(new Uint8Array(4));
    connection.receive(finalize);
    await vi.waitFor(() => expect(client.finalized).toBe(true));
    expect(client.finalText).toBe(tidy);
    connection.closed();
  });

  it("запись целиком", async () => {
    const service = await serviceWith(recognizes(spaced));
    const { client, connection } = await ready({ recognition: { provider: "elevenlabs", apiKey: KEY, url: service.httpUrl, model: "scribe_v2" } });
    connection.receive(WEBM);
    connection.receive(finalize);
    await vi.waitFor(() => expect(client.finalized).toBe(true));
    expect(client.finalText).toBe(tidy);
    connection.closed();
  });
});
