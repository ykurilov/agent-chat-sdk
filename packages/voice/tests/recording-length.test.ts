import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { recordingSeconds } from "../src/server/recognition/recording-length";
import { bytesOf, EBML_CLUSTER, EBML_VOID, mp4Box, mp4Durations, mp4Run, mp4Start, wav, webmPacket, webmPart, webmStart } from "./support/build-recordings";

const RECORDINGS = ["live.webm", "whole.webm", "opus.ogg", "fragments.mp4", "whole.mp4"];
const recordingOf = (name: string) => new Uint8Array(readFileSync(new URL(`./support/recordings/${name}`, import.meta.url)));
const joined = (parts: Uint8Array[]) => new Uint8Array(Buffer.concat(parts));
const repeated = (part: Uint8Array, times: number) => joined(Array.from({ length: times }, () => part));

const READERS = ["getUint8", "getUint16", "getUint32", "getBigUint64"] as const;

/**
 * Разбор идёт в общем потоке сервера: пока он не кончился, стоят все. Считаем чтения, а не секунды: секунды зависят от
 * загрузки машины. Чтений больше, чем байт в записи, — разбор возвращается к одному и тому же месту, обрываем его.
 */
function measuredLinearly(recording: Uint8Array) {
  let readsLeft = recording.byteLength;
  const spies = READERS.map((name) => {
    const original = DataView.prototype[name] as (this: DataView, ...input: unknown[]) => never;
    DataView.prototype[name] = function (this: DataView, ...input: unknown[]) {
      if (--readsLeft < 0) throw new Error("чтений больше, чем байт в записи");
      return original.apply(this, input);
    };
    return () => {
      DataView.prototype[name] = original;
    };
  });
  try {
    return recordingSeconds(recording);
  } finally {
    spies.forEach((restore) => restore());
  }
}

describe("длина записи: настоящие записи браузеров", () => {
  it.each(RECORDINGS)("%s — 10 секунд", (name) => {
    const seconds = recordingSeconds(recordingOf(name));
    expect(seconds).toBeGreaterThan(9.5);
    expect(seconds).toBeLessThan(11);
  });

  it.each(RECORDINGS)("%s без конца — длину не узнать", (name) => {
    const whole = recordingOf(name);
    expect(recordingSeconds(whole.subarray(0, whole.byteLength - 3))).toBeNull();
  });
});

describe("длина записи: злонамеренный файл не вешает сервер", () => {
  const PARTS = 40_000;

  it("mp4 из многих trun, каждый обещает кадры до конца файла", () => {
    const runs = Array.from({ length: PARTS }, (_, index) => mp4Run((PARTS - index - 1) * 4, 0x100));
    expect(measuredLinearly(bytesOf(mp4Start(), mp4Box("moof", mp4Box("traf", joined(runs)))))).toBeNull();
  });

  it("mp4 из многих stts, каждая обещает строки до конца файла", () => {
    const tables = Array.from({ length: PARTS }, (_, index) => mp4Durations((PARTS - index - 1) * 2));
    expect(measuredLinearly(mp4Start(joined(tables)))).toBeNull();
  });

  it("mp4 из многих честных таблиц — каждая прочитана один раз", () => {
    const tables = joined(Array.from({ length: PARTS }, () => mp4Durations(1, [[1, 1024]])));
    expect(measuredLinearly(mp4Start(tables))).toBeCloseTo((PARTS * 1024) / 48_000, 1);
  });

  it("слишком много частей — длину не считаем", () => {
    const measured = bytesOf(mp4Start(mp4Durations(1, [[10_000, 1024]])));
    expect(recordingSeconds(measured)).toBeCloseTo(213.3, 1);
    expect(measuredLinearly(bytesOf(measured, repeated(mp4Box("free"), 400_000)))).toBeNull();
  });

  it("части вложены друг в друга без конца", () => {
    let nested = mp4Box("free");
    for (let depth = 0; depth < 200; depth++) nested = mp4Box("moof", nested);
    expect(measuredLinearly(bytesOf(mp4Start(mp4Durations(1, [[100, 1024]])), nested))).toBeNull();
  });
});

describe("длина записи: файл противоречит сам себе — длину не узнать, а не «сколько успели»", () => {
  const packets = repeated(webmPacket(), 5);

  it("webm: целые пакеты сосчитаны", () => {
    expect(recordingSeconds(bytesOf(webmStart(), packets))).toBeCloseTo(0.3, 5);
  });

  it.each<[string, Uint8Array]>([
    ["размер части выходит за файл", webmPart(EBML_VOID, new Uint8Array(10), 100_000_000)],
    ["размер части неизвестен", bytesOf(EBML_VOID, [0xff], new Uint8Array(10))],
    ["часть больше той, в которой лежит", bytesOf(webmPart(EBML_CLUSTER, webmPart(EBML_VOID, new Uint8Array(10), 40)), new Uint8Array(100))],
    ["заголовок части оборван", new Uint8Array([0xa3])],
  ])("webm: после пакетов %s", (_name, tail) => {
    expect(recordingSeconds(bytesOf(webmStart(), packets, tail))).toBeNull();
  });

  it("ogg: после последней страницы лишнее", () => {
    expect(recordingSeconds(bytesOf(recordingOf("opus.ogg"), new TextEncoder().encode("OggS")))).toBeNull();
  });

  it("mp4: часть выходит за файл", () => {
    const sound = mp4Start(mp4Durations(1, [[100, 1024]]));
    expect(recordingSeconds(sound)).toBeCloseTo(2.13, 2);
    expect(recordingSeconds(bytesOf(sound, mp4Box("mdat", new Uint8Array(50)).subarray(0, 40)))).toBeNull();
  });

  it("секунд слишком мало для такого объёма", () => {
    const ballast = new Uint8Array(200_000);
    expect(recordingSeconds(bytesOf(webmStart(), packets, webmPart(EBML_VOID, ballast)))).toBeNull();
    expect(recordingSeconds(bytesOf(mp4Start(mp4Durations(1, [[5, 1024]])), mp4Box("mdat", ballast)))).toBeNull();
  });

  it("wav: размер звука больше файла или немыслимая частота", () => {
    expect(recordingSeconds(wav())).toBeCloseTo(2, 5);
    // Живая запись размера не знает и ставит заглушку.
    expect(recordingSeconds(wav({ statedBytes: 0xffffffff }))).toBeCloseTo(2, 5);
    expect(recordingSeconds(wav({ statedBytes: 9_000_000 }))).toBeNull();
    expect(recordingSeconds(wav({ sampleRate: 40_000_000 }))).toBeNull();
  });
});
