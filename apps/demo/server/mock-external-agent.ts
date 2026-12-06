import type { LanguageModelV4StreamPart } from "@ai-sdk/provider";
import type { LiveCorrection } from "@ykurilov/agent-chat-core";

/*
 * Внешний агент с долгим ходом (как RemoteClaude): вопрос с меткой «Внешнему агенту <метка>:» открывает ход, который пишет начало
 * и ждёт поправку. Поправку с той же меткой демо передаёт в идущий ход (`deliverCorrection`), агент отвечает на неё в том же
 * ответе и заканчивает. Метка разделяет параллельные тесты.
 */

const EXTERNAL_TAG = /Внешнему агенту ([a-z0-9]+):/;
const WAIT_LIMIT_MS = 30_000;
const inboxes = new Map<string, (text: string) => void>();

export function isExternalAgentQuestion(question: string): boolean {
  return EXTERNAL_TAG.test(question);
}

/** `deliverCorrection` демо: поправка с меткой идущего внешнего хода — доставлена, иначе — по-старому. */
export function deliverToExternalAgent(correction: LiveCorrection): boolean {
  const label = EXTERNAL_TAG.exec(correction.text)?.[1];
  const inbox = label ? inboxes.get(label) : undefined;
  if (!inbox) return false;
  inbox(correction.text.replace(EXTERNAL_TAG, "").trim());
  return true;
}

export function externalAgentStream(question: string, abortSignal: AbortSignal | undefined): ReadableStream<LanguageModelV4StreamPart> {
  const label = EXTERNAL_TAG.exec(question)![1]!;
  const usage = { inputTokens: { total: 0, noCache: 0, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 0, text: 0, reasoning: 0 } };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let done = false;
  return new ReadableStream<LanguageModelV4StreamPart>({
    start(controller) {
      controller.enqueue({ type: "stream-start", warnings: [] });
      controller.enqueue({ type: "text-start", id: "text-0" });
      controller.enqueue({ type: "text-delta", id: "text-0", delta: "Внешний агент начал работу." });
      controller.enqueue({ type: "text-end", id: "text-0" });
      const finish = (text: string) => {
        if (done) return;
        done = true;
        inboxes.delete(label);
        clearTimeout(timer);
        controller.enqueue({ type: "text-start", id: "text-1" });
        controller.enqueue({ type: "text-delta", id: "text-1", delta: text });
        controller.enqueue({ type: "text-end", id: "text-1" });
        controller.enqueue({ type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage });
        controller.close();
      };
      inboxes.set(label, (correction) => setTimeout(() => finish(`Внешний агент учёл: ${correction}`), 300));
      timer = setTimeout(() => finish("Внешний агент закончил без поправок."), WAIT_LIMIT_MS);
      abortSignal?.addEventListener(
        "abort",
        () => {
          inboxes.delete(label);
          clearTimeout(timer);
          if (done) return;
          done = true;
          controller.error(abortSignal.reason ?? new DOMException("aborted", "AbortError"));
        },
        { once: true },
      );
    },
    cancel() {
      inboxes.delete(label);
      clearTimeout(timer);
    },
  });
}
