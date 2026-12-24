import { createPcmConverter, wavHeader } from "./pcm";
import type { DriverEvents, RecognitionDriver } from "./recognition-driver";
import type { AudioFormat } from "./recognition-session";
import { MAX_COMPRESSED_BYTES_PER_SECOND, recordingSeconds } from "./recording-length";
import { requestTranscription, TranscriptionFailure } from "./transcription-request";
import type { TranscriptionRequest } from "./transcription-request";

/** Больше не принимает OpenAI (25 МБ); у PCM 16 кГц это 13 минут. */
const MAX_RECORDING_BYTES = 25_000_000 - 44;
/**
 * Сколько весит секунда обычной записи браузера: 48 кбит/с, нижний край их настроек для речи. Мерка для записи, чью длину
 * не прочитать. Только для расхода: отказывать по ней нельзя, плотная запись короче, чем кажется.
 */
const TYPICAL_COMPRESSED_BYTES_PER_SECOND = 6_000;
/** Запас к пределу записи: браузер мог дослать хвост. */
const SECONDS_SLACK = 5;
const TRANSCRIPTION_TIMEOUT_MS = 60_000;
/** Речи больше не нужно: выше этой частоты файл только тяжелее. */
const MAX_PCM_SAMPLE_RATE = 16_000;

/** Сервис принимает только готовую запись: копим звук и отдаём его одним файлом, когда человек закончил. */
export function createWholeRecordingDriver(input: { modelId: string; request: TranscriptionRequest; audio: AudioFormat; maxSessionSeconds: number; tidyText?: (text: string) => string }): RecognitionDriver {
  const { audio, maxSessionSeconds } = input;
  const pcmSampleRate = audio.audio_format === "pcm_s16le" ? Math.min(audio.sample_rate, MAX_PCM_SAMPLE_RATE) : null;
  const convert = audio.audio_format === "pcm_s16le" ? createPcmConverter({ sampleRate: audio.sample_rate, channels: audio.num_channels }, pcmSampleRate!) : null;
  const maxBytes = convert ? MAX_RECORDING_BYTES : Math.min(MAX_RECORDING_BYTES, maxSessionSeconds * MAX_COMPRESSED_BYTES_PER_SECOND);
  const aborting = new AbortController();
  let events: DriverEvents;
  let chunks: Uint8Array[] = [];
  let size = 0;
  let sent = false;
  let compressedSeconds = 0;

  function recordingFile(): File {
    if (pcmSampleRate !== null) return new File([wavHeader(size, pcmSampleRate), ...chunks] as BlobPart[], "audio.wav", { type: "audio/wav" });
    const { extension, type } = containerOf(chunks[0]!);
    return new File(chunks as BlobPart[], `audio.${extension}`, { type });
  }

  return {
    modelId: input.modelId,
    concludeTimeoutMs: TRANSCRIPTION_TIMEOUT_MS,
    open(driverEvents) {
      events = driverEvents;
      events.opened();
    },
    sendAudio(chunk) {
      // Копия: буфер куска принадлежит серверу и может быть занят следующим сообщением.
      const kept = convert ? convert(chunk) : chunk.slice();
      if (kept.byteLength === 0) return;
      if (size + kept.byteLength > maxBytes) return events.tooLong();
      size += kept.byteLength;
      chunks.push(kept);
    },
    conclude() {
      if (size === 0) return events.concluded();
      let lengthUnknown = false;
      if (!convert) {
        const longest = maxSessionSeconds + SECONDS_SLACK;
        const measured = recordingSeconds(Buffer.concat(chunks));
        if (measured !== null && measured > longest) return events.tooLong();
        lengthUnknown = measured === null;
        compressedSeconds = measured ?? Math.min(longest, size / TYPICAL_COMPRESSED_BYTES_PER_SECOND);
      }
      const file = recordingFile();
      chunks = [];
      sent = true;
      requestTranscription(input.request, file, aborting.signal, { duration: lengthUnknown }).then(
        ({ text, soundSeconds }) => {
          compressedSeconds = Math.max(compressedSeconds, soundSeconds ?? 0);
          events.committed(input.tidyText?.(text) ?? text);
          events.concluded();
        },
        (error: unknown) => {
          if (aborting.signal.aborted) return;
          events.failed(error instanceof TranscriptionFailure ? error.problem : { reason: "запись не отправлена" });
        },
      );
    },
    charged: () => sent,
    recordingSeconds: () => compressedSeconds,
    close() {
      chunks = [];
      aborting.abort();
    },
  };
}

/** Формат записи по её первым байтам: сервисы смотрят на расширение файла. Незнакомое считаем webm, как пишет Chrome. */
function containerOf(start: Uint8Array): { extension: string; type: string } {
  const text = (from: number, to: number) => String.fromCharCode(...start.subarray(from, to));
  if (text(4, 8) === "ftyp") return { extension: "mp4", type: "audio/mp4" };
  if (text(0, 4) === "OggS") return { extension: "ogg", type: "audio/ogg" };
  if (text(0, 4) === "RIFF") return { extension: "wav", type: "audio/wav" };
  if (text(0, 4) === "fLaC") return { extension: "flac", type: "audio/flac" };
  if (text(0, 3) === "ID3" || (start[0] === 0xff && (start[1]! & 0xe0) === 0xe0)) return { extension: "mp3", type: "audio/mpeg" };
  return { extension: "webm", type: "audio/webm" };
}
