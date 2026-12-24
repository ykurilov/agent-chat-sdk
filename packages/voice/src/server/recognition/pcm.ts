import { createResampler } from "../../pcm-resampler";

export interface PcmFormat {
  sampleRate: number;
  channels: number;
}

/** Приводит PCM s16le к одной дорожке нужной частоты. Куски могут рваться посреди отсчёта. */
export function createPcmConverter(from: PcmFormat, sampleRate: number): (chunk: Uint8Array) => Uint8Array {
  const frameBytes = from.channels * 2;
  let leftover = new Uint8Array(0);
  let output: number[] = [];
  const resample = createResampler(from.sampleRate, sampleRate, (sample) => output.push(Math.round(sample)));

  return (chunk) => {
    const bytes = new Uint8Array(leftover.length + chunk.length);
    bytes.set(leftover);
    bytes.set(chunk, leftover.length);
    const whole = bytes.length - (bytes.length % frameBytes);
    leftover = bytes.slice(whole);
    if (from.channels === 1 && from.sampleRate === sampleRate) return bytes.subarray(0, whole);

    const samples = new DataView(bytes.buffer, 0, whole);
    output = [];
    for (let offset = 0; offset < whole; offset += frameBytes) {
      let sum = 0;
      for (let channel = 0; channel < from.channels; channel++) sum += samples.getInt16(offset + channel * 2, true);
      resample(sum / from.channels);
    }
    const converted = new DataView(new ArrayBuffer(output.length * 2));
    output.forEach((sample, index) => converted.setInt16(index * 2, sample, true));
    return new Uint8Array(converted.buffer);
  };
}

/** Счёт длины PCM s16le с пределом: лишнее не берётся. */
export function createPcmLength({ sampleRate, channels }: PcmFormat, maxSeconds: number) {
  const frameBytes = channels * 2;
  const limit = Math.floor(maxSeconds * sampleRate) * frameBytes;
  let taken = 0;
  return {
    /** Кусок целиком или та его часть, что помещается в предел. */
    take(chunk: Uint8Array): Uint8Array {
      const part = chunk.byteLength > limit - taken ? chunk.subarray(0, limit - taken) : chunk;
      taken += part.byteLength;
      return part;
    },
    seconds: () => taken / (sampleRate * frameBytes),
  };
}

export type PcmLength = ReturnType<typeof createPcmLength>;

/** Заголовок WAV для одной дорожки PCM s16le. */
export function wavHeader(dataBytes: number, sampleRate: number): Uint8Array {
  const header = new DataView(new ArrayBuffer(44));
  const text = (offset: number, value: string) => [...value].forEach((letter, index) => header.setUint8(offset + index, letter.charCodeAt(0)));
  text(0, "RIFF");
  header.setUint32(4, 36 + dataBytes, true);
  text(8, "WAVEfmt ");
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, sampleRate, true);
  header.setUint32(28, sampleRate * 2, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  text(36, "data");
  header.setUint32(40, dataBytes, true);
  return new Uint8Array(header.buffer);
}
