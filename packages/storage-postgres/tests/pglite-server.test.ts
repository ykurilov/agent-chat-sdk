import type { EventEmitter } from "node:events";
import pg from "pg";
import { expect, it } from "vitest";
import { startTemporaryPostgres } from "./support/pglite-server";

it.each<[when: string, failingQuery: string, values: unknown[]]>([
  ["при выполнении", "insert into numbers values ($1)", [1]],
  ["при разборе", "selekt $1", [1]],
  ["при подстановке значений", "select $1::int", ["не число"]],
])("ошибка %s: на запрос с параметрами — один ответ «готов», следующий запрос получает свои строки", async (_when, failingQuery, values) => {
  const database = await startTemporaryPostgres();
  const client = new pg.Client({ connectionString: database.connectionString });
  try {
    await client.connect();
    await client.query("create table numbers (value int primary key)");
    await client.query("insert into numbers values (1)");

    let readyReplies = 0;
    (client as unknown as { connection: EventEmitter }).connection.on("readyForQuery", () => readyReplies++);
    await expect(client.query(failingQuery, values)).rejects.toThrow();
    expect((await client.query("select value from numbers")).rows).toEqual([{ value: 1 }]);
    expect(readyReplies).toBe(2);
  } finally {
    await client.end();
    await database.stop();
  }
});
