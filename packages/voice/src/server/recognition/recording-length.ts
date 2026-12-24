/** Плотнее браузеры звук не пишут, байт в секунду (384 кбит/с). */
export const MAX_COMPRESSED_BYTES_PER_SECOND = 48_000;
/** Заголовки занимают место и в записи без звука. */
const HEADER_BYTES = 4_096;
/** У обычной записи браузера около 50 частей на секунду звука: столько не наберётся и за полтора часа. */
const MAX_PARTS = 300_000;
const MAX_DEPTH = 16;

/**
 * Длина сжатой записи по ней самой, секунды: часы сервера её не знают, готовую запись можно прислать за мгновение.
 * Понимаем то, что пишут браузеры: Opus в webm и ogg, mp4, а ещё wav.
 * `null` — длину надёжно не узнать. Запись присылает браузер, ей не верим: оборвана, противоречит сама себе или секунд
 * слишком мало для её объёма — тоже `null`, а не «сколько успели сосчитать». Работа разбора линейна от размера записи.
 */
export function recordingSeconds(recording: Uint8Array): number | null {
  const reader = createReader(recording);
  const measure = measurerOf(reader);
  try {
    const seconds = measure?.(reader) ?? null;
    return seconds !== null && Number.isFinite(seconds) && seconds > 0 ? seconds : null;
  } catch (error) {
    // Читали за краем записи или её части либо частей слишком много.
    if (error instanceof RangeError) return null;
    throw error;
  }
}

type Reader = ReturnType<typeof createReader>;

function createReader(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let parts = 0;
  return {
    bytes,
    view,
    length: bytes.byteLength,
    /** Звать на каждую часть записи: сколько бы их ни назвал файл, разбор не вечный. */
    countPart() {
      if (++parts > MAX_PARTS) throw new RangeError("слишком много частей");
    },
    /** Только эта часть: чтение за её краем — `RangeError`. */
    part: (from: number, to: number) => new DataView(bytes.buffer, bytes.byteOffset + from, to - from),
    text: (from: number, size: number) => String.fromCharCode(...bytes.subarray(from, from + size)),
  };
}

/** Концы частей, внутри которых идёт разбор: вложенная не может выйти за ту, в которой лежит. */
function createNesting(length: number) {
  const ends = [length];
  return {
    /** Где кончается часть, в которой лежит байт `at`. */
    endAt(at: number): number {
      while (ends.length > 1 && at >= ends.at(-1)!) ends.pop();
      return ends.at(-1)!;
    },
    enter(end: number) {
      if (ends.length > MAX_DEPTH) throw new RangeError("слишком глубокая вложенность");
      ends.push(end);
    },
  };
}

/** Секунд меньше, чем нужно для такого объёма: файл назвал не свою длину. */
const isPlausible = (seconds: number, length: number) => length <= HEADER_BYTES + seconds * MAX_COMPRESSED_BYTES_PER_SECOND;

function measurerOf(reader: Reader): ((reader: Reader) => number | null) | null {
  if (reader.length < 12) return null;
  if (reader.view.getUint32(0) === EBML.header) return webmSeconds;
  if (reader.text(0, 4) === "OggS") return oggSeconds;
  if (reader.text(4, 4) === "ftyp") return mp4Seconds;
  if (reader.text(0, 4) === "RIFF") return wavSeconds;
  return null;
}

/** Длина пакета Opus по его первым байтам (RFC 6716, 3.1): длина кадра и число кадров. */
function opusPacketSeconds(first: number, second: number | undefined): number {
  const config = first >> 3;
  const step = config & 3;
  const frameMs = config < 12 ? [10, 20, 40, 60][step]! : config < 16 ? [10, 20][step & 1]! : [2.5, 5, 10, 20][step]!;
  const code = first & 3;
  const frames = code === 0 ? 1 : code === 3 ? (second ?? 0) & 0x3f : 2;
  return (frameMs * frames) / 1000;
}

const EBML = { header: 0x1a45dfa3, segment: 0x18538067, cluster: 0x1f43b675, blockGroup: 0xa0, tracks: 0x1654ae6b, track: 0xae, codec: 0x86, block: 0xa1, simpleBlock: 0xa3 };
/** В эти части заходим внутрь: содержимое идёт сразу за заголовком. */
const EBML_NESTED = new Set([EBML.segment, EBML.cluster, EBML.blockGroup, EBML.tracks, EBML.track]);
/** Живая запись не знает размера только у этих частей. */
const EBML_LIVE = new Set([EBML.segment, EBML.cluster]);

function webmSeconds({ bytes, length, text, countPart }: Reader): number | null {
  const nesting = createNesting(length);
  let seconds = 0;
  let at = 0;
  while (at < length) {
    countPart();
    const parentEnd = nesting.endAt(at);
    const idSize = Math.clz32(bytes[at]!) - 23;
    if (idSize > 4) return null;
    const sizeAt = at + idSize;
    if (sizeAt >= parentEnd) return null;
    const sizeSize = Math.clz32(bytes[sizeAt]!) - 23;
    if (sizeSize > 8) return null;
    const body = sizeAt + sizeSize;
    if (body > parentEnd) return null;
    let id = 0;
    for (let index = at; index < sizeAt; index++) id = id * 256 + bytes[index]!;
    let size = bytes[sizeAt]! & (0xff >> sizeSize);
    let unknownSize = size === 0xff >> sizeSize;
    for (let index = sizeAt + 1; index < body; index++) {
      size = size * 256 + bytes[index]!;
      unknownSize &&= bytes[index] === 0xff;
    }
    if (unknownSize) {
      if (!EBML_LIVE.has(id)) return null;
      at = body;
      continue;
    }
    const end = body + size;
    if (end > parentEnd) return null;
    if (EBML_NESTED.has(id)) {
      nesting.enter(end);
      at = body;
      continue;
    }
    if (id === EBML.codec && !text(body, Math.min(size, 6)).startsWith("A_OPUS")) return null;
    if (id === EBML.block || id === EBML.simpleBlock) {
      // Номер дорожки, время (2 байта), флаги, затем сам пакет.
      const flagsAt = body + (Math.clz32(bytes[body]!) - 23) + 2;
      if (flagsAt + 1 >= end || (bytes[flagsAt]! & 0x06) !== 0) return null;
      seconds += opusPacketSeconds(bytes[flagsAt + 1]!, flagsAt + 2 < end ? bytes[flagsAt + 2] : undefined);
    }
    at = end;
  }
  return isPlausible(seconds, length) ? seconds : null;
}

const OGG_PAGE_HEADER_BYTES = 27;

function oggSeconds({ bytes, length, text, countPart }: Reader): number | null {
  let seconds = 0;
  let packets = 0;
  /** Первые байты текущего пакета: он может продолжаться на следующей странице. */
  let head: number[] = [];
  let at = 0;
  while (at < length) {
    if (at + OGG_PAGE_HEADER_BYTES > length || text(at, 4) !== "OggS") return null;
    const segments = bytes[at + 26]!;
    let body = at + OGG_PAGE_HEADER_BYTES + segments;
    for (let index = 0; index < segments; index++) {
      countPart();
      const size = bytes[at + OGG_PAGE_HEADER_BYTES + index];
      if (size === undefined || body + size > length) return null;
      if (head.length < 8) head.push(...bytes.subarray(body, body + Math.min(size, 8 - head.length)));
      body += size;
      if (size === 255) continue;
      const name = String.fromCharCode(...head);
      if (packets === 0 && name !== "OpusHead") return null;
      if (name !== "OpusHead" && name !== "OpusTags" && head.length > 0) seconds += opusPacketSeconds(head[0]!, head[1]);
      packets++;
      head = [];
    }
    at = body;
  }
  // Последний пакет не закончен: запись оборвана.
  if (head.length > 0) return null;
  return isPlausible(seconds, length) ? seconds : null;
}

const MP4_NESTED = new Set(["moov", "trak", "mdia", "minf", "stbl", "mvex", "moof", "traf"]);
/** Короче кадров у звука в mp4 почти не бывает: таблицей с нулевыми длинами счёт не занизить. */
const MP4_MIN_SAMPLE_SECONDS = 0.02;

function mp4Seconds({ view, length, text, countPart, part }: Reader): number | null {
  let tracks = 0;
  let timescale = 0;
  let ticks = 0;
  let samples = 0;
  let trackDefault = 0;
  let fragmentDefault = 0;

  function add(count: number, duration: number) {
    samples += count;
    ticks += count * duration;
  }

  /** `box` — содержимое одной части: строк в таблице не больше, чем в ней помещается, что бы ни обещал счётчик. */
  function read(type: string, box: DataView) {
    const flags = box.getUint32(0) & 0xffffff;
    if (type === "mdhd") timescale = box.getUint32(box.getUint8(0) === 1 ? 20 : 12);
    if (type === "trex") trackDefault = box.getUint32(12);
    if (type === "stts") {
      for (const row of rows(box, 8, 8, box.getUint32(4))) add(box.getUint32(row), box.getUint32(row + 4));
    }
    if (type === "tfhd") fragmentDefault = flags & 0x8 ? box.getUint32(8 + (flags & 0x1 ? 8 : 0) + (flags & 0x2 ? 4 : 0)) : trackDefault;
    if (type === "trun") {
      const count = box.getUint32(4);
      if (!(flags & 0x100)) return add(count, fragmentDefault);
      const first = 8 + (flags & 0x1 ? 4 : 0) + (flags & 0x4 ? 4 : 0);
      const step = 4 * [0x100, 0x200, 0x400, 0x800].filter((flag) => flags & flag).length;
      for (const row of rows(box, first, step, count)) add(1, box.getUint32(row));
    }
  }

  function* rows(box: DataView, first: number, step: number, count: number) {
    if (first + count * step > box.byteLength) throw new RangeError("таблица больше своей части");
    for (let index = 0; index < count; index++) {
      countPart();
      yield first + index * step;
    }
  }

  const nesting = createNesting(length);
  let at = 0;
  while (at < length) {
    countPart();
    const parentEnd = nesting.endAt(at);
    if (at + 8 > parentEnd) return null;
    const type = text(at + 4, 4);
    const shortSize = view.getUint32(at);
    const headerSize = shortSize === 1 ? 16 : 8;
    const size = shortSize === 1 ? Number(view.getBigUint64(at + 8)) : shortSize === 0 ? length - at : shortSize;
    const end = at + size;
    if (size < headerSize || end > parentEnd) return null;
    if (type === "trak") tracks++;
    if (MP4_NESTED.has(type)) {
      nesting.enter(end);
      at += headerSize;
      continue;
    }
    if (["mdhd", "trex", "stts", "tfhd", "trun"].includes(type)) read(type, part(at + headerSize, end));
    at = end;
  }
  if (tracks !== 1 || timescale === 0 || samples === 0) return null;
  const seconds = Math.max(ticks / timescale, samples * MP4_MIN_SAMPLE_SECONDS);
  return isPlausible(seconds, length) ? seconds : null;
}

/** 48 кГц, две дорожки, 32 бита: больше у записи голоса не бывает. */
const MAX_WAV_BYTES_PER_SECOND = 48_000 * 2 * 4;

function wavSeconds({ view, length, text, countPart }: Reader): number | null {
  let bytesPerSecond = 0;
  let at = 12;
  while (at + 8 <= length) {
    countPart();
    const type = text(at, 4);
    const size = view.getUint32(at + 4, true);
    const body = at + 8;
    if (type === "fmt ") {
      const format = view.getUint16(body, true);
      // 1 — целые отсчёты, 3 — дробные; у остального длина от размера не зависит.
      if (format !== 1 && format !== 3) return null;
      bytesPerSecond = (view.getUint32(body + 4, true) * view.getUint16(body + 2, true) * view.getUint16(body + 14, true)) / 8;
    }
    if (type === "data") {
      // Живая запись размера не знает и ставит заглушку: считаем то, что пришло.
      const isPlaceholder = size === 0 || size === 0xffffffff;
      if (bytesPerSecond === 0 || bytesPerSecond > MAX_WAV_BYTES_PER_SECOND || (!isPlaceholder && body + size > length)) return null;
      return (length - body) / bytesPerSecond;
    }
    at = body + size + (size % 2);
  }
  return null;
}
