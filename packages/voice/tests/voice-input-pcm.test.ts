import { afterEach, describe, expect, it, vi } from "vitest";
import { createVoiceInput } from "../src/index";
import { createHarness, FakeMediaRecorder, FakeWebSocket, settle } from "./support/fakes";

afterEach(() => vi.useRealTimers());

class FakeWorkletNode {
  static last: FakeWorkletNode | undefined;
  port = { onmessage: null as ((event: { data: Float32Array }) => void) | null };
  constructor() {
    FakeWorkletNode.last = this;
  }
  disconnect() {}
}
class FakeAudioContext {
  static last: FakeAudioContext | undefined;
  static broken = false;
  sampleRate = 48_000;
  closed = false;
  audioWorklet = {
    addModule: async () => {
      if (FakeAudioContext.broken) throw new Error("CSP");
    },
  };
  constructor() {
    FakeAudioContext.last = this;
  }
  resume = async () => {};
  createMediaStreamSource = () => ({ connect() {}, disconnect() {} });
  close = async () => {
    this.closed = true;
  };
}

async function start(readyMessage: object, options: object = {}) {
  const harness = createHarness();
  FakeAudioContext.broken = false;
  const session = createVoiceInput({
    ...harness.options,
    mode: "relay",
    relayUrl: "wss://app.test/stream",
    AudioContext: FakeAudioContext as never,
    AudioWorkletNode: FakeWorkletNode as never,
    ...options,
  }).start(harness.listener);
  await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
  harness.socket().open();
  await settle();
  return { harness, session, ready: async () => (harness.socket().receive({ ready: true, max_session_seconds: 300, ...readyMessage }), settle()) };
}

const pcm = { audio_format: "pcm_s16le", sample_rate: 16_000, num_channels: 1 };

describe("диктовка: сервер просит сырой звук", () => {
  it("браузер говорит, что умеет PCM; без просьбы сервера запись прежняя", async () => {
    const { harness, ready } = await start({});
    expect(JSON.parse(harness.socket().sent[0] as string)).toEqual({ audio_format: "auto", can_wait_text: true, can_send_pcm: true });
    await ready();
    expect(FakeMediaRecorder.instances).toHaveLength(1);
  });

  it("по просьбе шлёт PCM нужной частоты, по «стоп» — остаток и команду «закрепи»", async () => {
    const { harness, session, ready } = await start(pcm);
    await ready();
    expect(FakeMediaRecorder.instances).toHaveLength(0);
    expect(harness.events).toEqual(["connected"]);
    // 150 мс звука при 48 кГц: один кусок 120 мс сразу и остаток 30 мс после «стоп».
    FakeWorkletNode.last!.port.onmessage!({ data: new Float32Array(7_200).fill(0.5) });
    await settle();
    session.stop();
    await settle();
    const [, first, tail, command] = harness.socket().sent as [string, ArrayBuffer, ArrayBuffer, string];
    expect([first.byteLength, tail.byteLength]).toEqual([1920 * 2, 480 * 2]);
    expect(new Int16Array(first).every((sample) => sample === 16384)).toBe(true);
    expect(JSON.parse(command)).toEqual({ type: "finalize" });
    expect(harness.stream.released).toBe(true);
    expect(FakeAudioContext.last!.closed).toBe(true);
  });

  it("захват не запустился (CSP) — та же диктовка идёт обычной записью по тому же соединению, без ошибки", async () => {
    const harness = createHarness();
    const input = createVoiceInput({ ...harness.options, mode: "relay", relayUrl: "wss://app.test/stream", AudioContext: FakeAudioContext as never, AudioWorkletNode: FakeWorkletNode as never });
    FakeAudioContext.broken = true;
    const session = input.start(harness.listener);
    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
    const socket = harness.socket();
    socket.open();
    socket.receive({ ready: true, max_session_seconds: 300, ...pcm });
    await vi.waitFor(() => expect(socket.sent).toHaveLength(2));
    expect(JSON.parse(socket.sent[1] as string)).toEqual({ type: "pcm_unavailable" });
    expect(FakeAudioContext.last!.closed).toBe(true);
    expect(harness.stream.released).toBe(false);
    expect(harness.events).toEqual([]);
    socket.receive({ ready: true, max_session_seconds: 300 });
    expect(harness.events).toEqual(["connected"]);
    expect(FakeMediaRecorder.instances).toHaveLength(1);
    expect(socket.closedByClient).toBe(false);
    expect(FakeWebSocket.instances).toHaveLength(1);
    session.cancel();

    // Следующая диктовка на этой странице PCM уже не обещает.
    input.start(harness.listener);
    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2));
    harness.socket().open();
    expect(JSON.parse(harness.socket().sent[0] as string)).not.toHaveProperty("can_send_pcm");
  });

  it("отмена, пока захват не запускается, — серверу ничего не шлём", async () => {
    const { harness, session, ready } = await start(pcm);
    FakeAudioContext.broken = true;
    const opening = ready();
    session.cancel();
    await opening;
    await settle();
    expect(harness.socket().sent).toHaveLength(1);
    expect(harness.events).toEqual([]);
    expect(harness.stream.released).toBe(true);
  });

  it("отмена, пока захват запускается, — тишина и свободный микрофон", async () => {
    const { harness, session, ready } = await start(pcm);
    const opening = ready();
    session.cancel();
    await opening;
    expect(harness.events).toEqual([]);
    expect(harness.stream.released).toBe(true);
    expect(FakeAudioContext.last!.closed).toBe(true);
  });

  it("сервер назвал срок ответа после «стоп» — ждём его, а не 3 секунды", async () => {
    const { harness, session, ready } = await start({ finalize_timeout_ms: 60_000 });
    await ready();
    vi.useFakeTimers();
    session.stop();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(harness.events).toEqual(["connected"]);
    harness.socket().receive({ tokens: [{ text: "Привет", is_final: true }, { text: "<fin>", is_final: true }] });
    expect(harness.events).toEqual(["connected", "text:Привет|", "end"]);
  });
});
