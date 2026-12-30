import { setImmediate as afterQueuedImmediates } from "node:timers/promises";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { emptyDatabaseSnapshot } from "./pglite-snapshot";

export interface TemporaryPostgres {
  connectionString: string;
  stop(): Promise<void>;
}

const READY_FOR_QUERY = "Z".charCodeAt(0);
/** Шаги запроса с параметрами: Parse, Bind, Describe, Execute, Close, Flush. «Готов» PostgreSQL отвечает не на них, а на Sync. */
const EXTENDED_QUERY_STEPS = new Set([..."PBDECH"].map((type) => type.charCodeAt(0)));

/** Ответ базы без сообщений «готов». Сообщение протокола: байт типа, затем длина (4 байта, считая саму себя) и тело. */
function withoutReadyForQuery(reply: Buffer): Buffer {
  const kept: Buffer[] = [];
  for (let start = 0; start < reply.length; ) {
    const end = start + 1 + reply.readInt32BE(start + 1);
    if (reply[start] !== READY_FOR_QUERY) kept.push(reply.subarray(start, end));
    start = end;
  }
  return Buffer.concat(kept);
}

/**
 * На ошибку в запросе с параметрами pglite отвечает «готов» дважды: сразу после ошибки и ещё раз на Sync. Настоящий PostgreSQL —
 * один раз, на Sync. Если два ответа приходят порознь, `pg` принимает лишний за ответ на следующий запрос, и дальше все ответы
 * сдвинуты на один: чужие строки в результате и ошибка «Received unexpected rowDescription» в простаивающем пуле.
 */
function answerReadyOncePerQuery(database: PGlite): void {
  const execute = database.execProtocolRawStream.bind(database);
  database.execProtocolRawStream = async (message, options) => {
    if (!EXTENDED_QUERY_STEPS.has(message[0]!)) return await execute(message, options);
    // Граница порции может пройти внутри сообщения, поэтому ответ на шаг собирается целиком.
    const chunks: Uint8Array[] = [];
    await execute(message, { ...options, onRawData: (chunk) => chunks.push(Uint8Array.from(chunk)) });
    const reply = withoutReadyForQuery(Buffer.concat(chunks));
    if (reply.length > 0) options?.onRawData?.(reply);
  };
}

/**
 * Встроенный PostgreSQL (pglite) за обычным сетевым протоколом: адаптер подключается к нему
 * тем же драйвером `pg`, что и к настоящей базе. Каждый вызов — новая пустая база.
 * pglite — база на одно соединение; сервер сокета склеивает несколько подключений в одно (`maxConnections`),
 * поэтому повторное открытие и запросы «сбоку» работают. Блокировки сеанса (`pg_advisory_lock`) при этом общие для
 * всех подключений и ничего не исключают: блокировку миграций проверяет только прогон на настоящем PostgreSQL.
 */
/** `maxConnections` — сколько подключений сервер сокета держит разом (по умолчанию четыре). */
export async function startTemporaryPostgres(options: { maxConnections?: number } = {}): Promise<TemporaryPostgres> {
  const database = await PGlite.create({ loadDataDir: await emptyDatabaseSnapshot() });
  answerReadyOncePerQuery(database);
  const server = new PGLiteSocketServer({ db: database, host: "127.0.0.1", port: 0, maxConnections: options.maxConnections ?? 4 });
  await server.start();
  return {
    connectionString: `postgres://postgres@${server.getServerConn()}/postgres`,
    async stop() {
      // Подключение, которое клиент уже закрыл, сервер сокета отцепляет в своём `setImmediate` и при этом спрашивает базу,
      // открыта ли транзакция: закрыть базу раньше — упасть в его обработчике. Наш `setImmediate` идёт после уже назначенных,
      // а остальные подключения `server.stop()` отцепляет сам в том же проходе цикла событий, пока база открыта.
      await afterQueuedImmediates();
      await server.stop();
      await database.close();
    },
  };
}
