/** Записи, собранные по байтам: повреждённые и злонамеренные, каких настоящий браузер не пишет. */

export const bytesOf = (...parts: Array<number[] | Uint8Array>) => new Uint8Array(Buffer.concat(parts.map((part) => Uint8Array.from(part))));
const uint32 = (value: number) => [value >>> 24, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
const ascii = (text: string) => [...text].map((letter) => letter.charCodeAt(0));

const UNKNOWN_SIZE = [0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff];
export const EBML_VOID = [0xec];
export const EBML_CLUSTER = [0x1f, 0x43, 0xb6, 0x75];

/** Часть webm; размер в четырёх байтах можно назвать и неверный. */
export const webmPart = (id: number[], body: Uint8Array, statedSize = body.byteLength) => {
  const size = uint32(statedSize);
  return bytesOf(id, [size[0]! | 0x10, ...size.slice(1)], body);
};
/** Начало живой записи: размер целого и куска неизвестен, дальше идут пакеты звука. */
export const webmStart = () => bytesOf([0x1a, 0x45, 0xdf, 0xa3, 0x80], [0x18, 0x53, 0x80, 0x67], UNKNOWN_SIZE, EBML_CLUSTER, UNKNOWN_SIZE);
/** Пакет Opus на 60 мс: в webm займёт ровно `size` байт. */
export const webmPacket = (size = 200) => {
  const body = new Uint8Array(size - 5);
  body.set([0x81, 0, 0, 0x80, 3 << 3]);
  return webmPart([0xa3], body);
};

export const mp4Box = (type: string, ...content: Array<number[] | Uint8Array>) => {
  const body = bytesOf(...content);
  return bytesOf(uint32(body.byteLength + 8), ascii(type), body);
};
export const MP4_TIMESCALE = 48_000;
/** Одна дорожка со шкалой времени 48 000 и длиной кадра 1024 по умолчанию; `table` — таблица длин. */
export const mp4Start = (...table: Uint8Array[]) =>
  bytesOf(
    mp4Box("ftyp", ascii("isom"), uint32(0)),
    mp4Box(
      "moov",
      mp4Box("trak", mp4Box("mdia", mp4Box("mdhd", uint32(0), uint32(0), uint32(0), uint32(MP4_TIMESCALE), uint32(0)), ...table)),
      mp4Box("mvex", mp4Box("trex", uint32(0), uint32(1), uint32(1), uint32(1024), uint32(0), uint32(0))),
    ),
  );
/** Кусок записи: `count` кадров; `flags` 0x100 — у каждого кадра своя длина (`durations`). */
export const mp4Run = (count: number, flags = 0, durations: number[] = []) => mp4Box("trun", uint32(flags), uint32(count), ...durations.map(uint32));
export const mp4Durations = (statedEntries: number, entries: Array<[count: number, duration: number]> = []) =>
  mp4Box("stts", uint32(0), uint32(statedEntries), ...entries.flat().map(uint32));

export function wav({ sampleRate = 16_000, soundBytes = 64_000, statedBytes = soundBytes }: { sampleRate?: number; soundBytes?: number; statedBytes?: number } = {}) {
  const file = new Uint8Array(44 + soundBytes);
  const view = new DataView(file.buffer);
  file.set(ascii("RIFF"), 0);
  file.set(ascii("WAVEfmt "), 8);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  file.set(ascii("data"), 36);
  view.setUint32(40, statedBytes, true);
  return file;
}
