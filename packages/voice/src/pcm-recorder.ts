import { createResampler } from "./pcm-resampler";

const CAPTURE_PROCESSOR_NAME = "voice-input-capture";

/**
 * Код процессора захвата: отдаёт звук микрофона (одна дорожка) кусками по ≈ 10 мс. Лежит строкой и грузится через `Blob`,
 * чтобы приложению не нужен был отдельный файл. При жёсткой политике содержимого в ней нужен `script-src blob:`.
 */
const CAPTURE_WORKLET_SOURCE = `
class VoiceInputCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.size = Math.ceil(sampleRate * 0.01);
    this.buffer = new Float32Array(this.size);
    this.filled = 0;
  }
  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (!channel) return true;
    let offset = 0;
    while (offset < channel.length) {
      const take = Math.min(this.size - this.filled, channel.length - offset);
      this.buffer.set(channel.subarray(offset, offset + take), this.filled);
      this.filled += take;
      offset += take;
      if (this.filled === this.size) {
        this.port.postMessage(this.buffer, [this.buffer.buffer]);
        this.buffer = new Float32Array(this.size);
        this.filled = 0;
      }
    }
    return true;
  }
}
registerProcessor(${JSON.stringify(CAPTURE_PROCESSOR_NAME)}, VoiceInputCapture);
`;

export interface PcmRecorderOptions {
  stream: MediaStream;
  /** Частота, которую просит сервер. */
  sampleRate: number;
  chunkMs: number;
  AudioContext: typeof AudioContext;
  AudioWorkletNode: typeof AudioWorkletNode;
  /** Кусок звука: PCM s16le, одна дорожка. */
  onChunk(chunk: ArrayBuffer): void;
  /** Запись остановлена, последний кусок уже отдан. */
  onStop(): void;
}

export interface PcmRecorder {
  /** Захват пошёл; отказ — браузер не дал его запустить. */
  readonly started: Promise<void>;
  /** Остановить запись и отдать остаток. Можно звать и до `started`; повторный вызов безвреден. */
  stop(): void;
}

/** Запись микрофона сырым звуком: для сервисов распознавания, которые не понимают webm и mp4. */
export function startPcmRecorder(options: PcmRecorderOptions): PcmRecorder {
  const context = new options.AudioContext();
  let source: MediaStreamAudioSourceNode | undefined;
  let node: AudioWorkletNode | undefined;
  let stopped = false;
  const chunk = new Int16Array(Math.max(1, Math.round((options.sampleRate * options.chunkMs) / 1000)));
  let filled = 0;

  function flush() {
    if (filled > 0) options.onChunk(chunk.slice(0, filled).buffer);
    filled = 0;
  }

  const resample = createResampler(context.sampleRate, options.sampleRate, (sample) => {
    const clipped = Math.max(-1, Math.min(1, sample));
    chunk[filled++] = Math.round(clipped * (clipped < 0 ? 32768 : 32767));
    if (filled === chunk.length) flush();
  });

  async function start() {
    void context.resume().catch(() => undefined);
    const moduleUrl = URL.createObjectURL(new Blob([CAPTURE_WORKLET_SOURCE], { type: "application/javascript" }));
    try {
      await context.audioWorklet.addModule(moduleUrl);
    } finally {
      URL.revokeObjectURL(moduleUrl);
    }
    if (stopped) return;
    source = context.createMediaStreamSource(options.stream);
    node = new options.AudioWorkletNode(context, CAPTURE_PROCESSOR_NAME);
    node.port.onmessage = (event: MessageEvent<Float32Array>) => {
      for (const sample of event.data) resample(sample);
    };
    // Узел никуда не выведен: микрофон не должен звучать в динамиках.
    source.connect(node);
  }

  return {
    started: start(),
    stop() {
      if (stopped) return;
      stopped = true;
      if (node) {
        node.port.onmessage = null;
        node.disconnect();
        source?.disconnect();
        flush();
        options.onStop();
      }
      void context.close().catch(() => undefined);
    },
  };
}
