import { describe, expect, it, vi } from "vitest";
import { newStoredMessage } from "../../../src/conversation/types";
import type { AgentChatMessage, StoredMessage } from "../../../src/conversation/types";
import {
  continuedAnswerIdsOf,
  createTurnSteering,
  deliveredCorrectionIdsOf,
  deliveredCorrectionPart,
  steerPart,
  withDeliveredCorrectionsPlaced,
} from "../../../src/steering/turn-steering";
import { createLiveCorrections } from "../../../src/steering/live-corrections";

const written = (id: string) => async (parentId: string): Promise<StoredMessage> =>
  newStoredMessage({ id, chatId: "c", parentId, role: "user", parts: [{ type: "text", text: id }, steerPart()] });

const user = (id: string, text: string, steer = false): AgentChatMessage =>
  ({ id, role: "user", parts: [{ type: "text", text }, ...(steer ? [steerPart()] : [])] }) as AgentChatMessage;
const answer = (id: string, parts: AgentChatMessage["parts"]): AgentChatMessage => ({ id, role: "assistant", parts }) as AgentChatMessage;
const text = (value: string) => ({ type: "text" as const, text: value });

describe("доставка поправки в идущий ход", () => {
  it("доставленная не ждёт границы шага и не достаётся новому ходу; порядок и родители прежние", async () => {
    const steering = createTurnSteering();
    const deliver = vi.fn(async (_message: StoredMessage) => true);
    const turn = steering.begin("c", "a1", deliver);
    const [first, second] = await Promise.all([steering.accept("c", written("p1")), steering.accept("c", written("p2"))]);
    expect([first?.parentId, second?.parentId]).toEqual(["a1", "p1"]);
    expect(deliver.mock.calls.map(([message]) => message.id)).toEqual(["p1", "p2"]);
    expect(turn.waiting()).toBe(false);
    expect(steering.deliveredIn("c", "p1")).toBe(true);
    expect(turn.close()).toBe(0);
    expect(await turn.settled()).toEqual([]);
  });

  it("не доставлена или упала — ждёт по-старому; после неё следующие не доставляются, чтобы не обогнать", async () => {
    const steering = createTurnSteering();
    const deliver = vi.fn().mockRejectedValueOnce(new Error("нет связи")).mockResolvedValue(true);
    const turn = steering.begin("c", "a1", deliver);
    await steering.accept("c", written("p1"));
    await steering.accept("c", written("p2"));
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(turn.waiting()).toBe(true);
    expect(steering.deliveredIn("c", "p1")).toBe(false);
    expect(turn.close()).toBe(2);
    expect((await turn.settled()).map((message) => message.id)).toEqual(["p1", "p2"]);
  });

  it("доставленные, затем недоставленная: новый ход только по недоставленной, родитель — предыдущая", async () => {
    const steering = createTurnSteering();
    const deliver = vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false);
    const turn = steering.begin("c", "a1", deliver);
    await steering.accept("c", written("p1"));
    const late = await steering.accept("c", written("p2"));
    expect(late?.parentId).toBe("p1");
    expect(turn.close()).toBe(1);
    expect((await turn.settled()).map((message) => message.id)).toEqual(["p2"]);
  });
});

describe("доставленная поправка в истории", () => {
  const delivered = user("p1", "синим", true);
  const marked = answer("a1", [text("Начал."), deliveredCorrectionPart(delivered), text("Учёл синий.")]);

  it("ид доставленных — по отметкам в ответах", () => {
    expect([...deliveredCorrectionIdsOf([user("u1", "сайт"), marked, delivered])]).toEqual(["p1"]);
  });

  it("модель видит поправку на месте доставки, между частями ответа", () => {
    const placed = withDeliveredCorrectionsPlaced([user("u1", "сайт"), marked, delivered, user("u2", "шрифт")]);
    expect(placed.map((message) => [message.role, message.parts.filter((part) => part.type === "text").map((part) => (part as { text: string }).text).join("")])).toEqual([
      ["user", "сайт"],
      ["assistant", "Начал."],
      ["user", "синим"],
      ["assistant", "Учёл синий."],
      ["user", "шрифт"],
    ]);
    // Те же байты на каждом ходе: кэш модели цел.
    expect(JSON.stringify(withDeliveredCorrectionsPlaced([user("u1", "сайт"), marked, delivered]))).toBe(JSON.stringify(withDeliveredCorrectionsPlaced([user("u1", "сайт"), marked, delivered])));
  });

  it("без доставленных — та же история тем же массивом", () => {
    const history = [user("u1", "сайт"), answer("a1", [text("Готово.")])];
    expect(withDeliveredCorrectionsPlaced(history)).toBe(history);
  });

  it("доставленная поправка в конце ветки — не продолжение: на неё уже ответили", () => {
    const stored = (message: AgentChatMessage) => ({ ...message }) as Pick<StoredMessage, "id" | "role" | "parts">;
    expect(continuedAnswerIdsOf([user("u1", "сайт"), marked, delivered].map(stored))).toEqual([]);
    expect(continuedAnswerIdsOf([user("u1", "сайт"), marked, delivered, user("p2", "крупнее", true)].map(stored))).toEqual(["a1"]);
  });
});

describe("доставка после конца ответа", () => {
  const correction = user("p1", "синим", true);

  it("ответ уже дописан, приложение сказало «да» — доставлена; отметка уходит отдельно (`markLate`), не в поток", async () => {
    const markLate = vi.fn();
    const emitted = vi.fn();
    const live = createLiveCorrections({ turnSignal: () => undefined, logError: vi.fn(), chatId: "c", markLate });
    live.marks.open(emitted);
    let answer!: (value: boolean) => void;
    const delivering = live.deliver(correction, () => new Promise<boolean>((resolve) => (answer = resolve)));
    await vi.waitFor(() => expect(answer).toBeTypeOf("function"));
    live.close();
    answer(true);
    expect(await delivering).toBe(true);
    expect(emitted).not.toHaveBeenCalled();
    expect(markLate).toHaveBeenCalledWith(deliveredCorrectionPart(correction));
  });

  it("без `markLate` — по-старому: не доставлена, поправка ждёт", async () => {
    const live = createLiveCorrections({ turnSignal: () => undefined, logError: vi.fn(), chatId: "c" });
    let answer!: (value: boolean) => void;
    const delivering = live.deliver(correction, () => new Promise<boolean>((resolve) => (answer = resolve)));
    await vi.waitFor(() => expect(answer).toBeTypeOf("function"));
    live.close();
    answer(true);
    expect(await delivering).toBe(false);
  });
});
