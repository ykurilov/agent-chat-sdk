import { getToolName, isToolUIPart } from "ai";
import type { DynamicToolUIPart, ToolUIPart } from "ai";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ImageRetryOfCall } from "../agent-chat-extensions";
import type { AgentChatMessage, ImageRetryView } from "../chat-types";
import { stoppedToolCallReasons } from "../labels";
import { fetchWithDeadline } from "../liveness/request-deadline";

/** Идущий повтор без потока событий: как часто перечитывать историю. */
const POLL_MS = 3000;

/** Повтор для вызова картинок этого ответа; `undefined` — ответ не закончен, вызов не дописан или сервер одну картинку не повторяет. */
export type DescribeImageRetry = (message: AgentChatMessage, part: ToolUIPart | DynamicToolUIPart) => ImageRetryOfCall | undefined;

type Place = { messageId: string; toolCallId: string; number: number };
const keyOf = ({ messageId, toolCallId, number }: Place) => JSON.stringify([messageId, toolCallId, number]);

export interface UseImageRetryOptions {
  chatUrl: string;
  /** Сервер умеет повторять одну картинку (`imageRetry: true` в истории). */
  supported: boolean;
  /** Предел картинок на ответ (`imageRetryLimit` в истории). */
  maxImagesPerAnswer: number | undefined;
  /** Поток событий открыт: об итоге скажет событие, опрос не нужен. */
  eventsOpen: boolean;
  /** Повтор можно начать: есть право `retry`, чат открыт. */
  allowed: boolean;
  messages: readonly AgentChatMessage[];
  /** Ответ, который ещё идёт: сервер повтор в нём не примет. У живого ответа состояния в метаданных может не быть. */
  unfinishedAnswerId: string | undefined;
  setMessages(change: (current: AgentChatMessage[]) => AgentChatMessage[]): void;
  request(url: string, init?: RequestInit): Promise<Response>;
  requestTimeoutMs(): number;
  chatSignal(): AbortSignal;
  refresh(signal: AbortSignal): Promise<unknown>;
  /** Новое нажатие и отказ сервера: показать или убрать его слова. */
  onStart(): void;
  onRefused(response: Response): Promise<void>;
}

/**
 * Повтор одной картинки ответа. Нажатие сразу рисует место заново, не дожидаясь сервера; дальше состояние ведёт история
 * (`metadata.imageRetries`): её перечитывает событие `image-retry-changed`, а пока поток событий закрыт — опрос.
 */
export function useImageRetry(options: UseImageRetryOptions): DescribeImageRetry | undefined {
  const { chatUrl, supported, maxImagesPerAnswer, eventsOpen, allowed, messages, unfinishedAnswerId } = options;
  const latest = useRef(options);
  latest.current = options;
  /** Нажатые места, о которых сервер ещё не ответил. Ref — чтобы второе нажатие до перерисовки не ушло на сервер. */
  const pressed = useRef(new Set<string>());
  const [pressedShown, setPressedShown] = useState<ReadonlySet<string>>(new Set());
  useEffect(
    () => () => {
      pressed.current = new Set();
      setPressedShown(new Set());
    },
    [chatUrl],
  );

  // Быстрый повтор кончается раньше, чем приходит ответ на нажатие: его события уже прошли, а чтения по ним отброшены или
  // закрыты пометкой «рисуется». Поэтому после пометки история читается ещё раз — эффектом, когда пометка уже на экране.
  const [accepted, setAccepted] = useState(0);
  useEffect(() => {
    if (accepted === 0) return;
    const { chatSignal, refresh } = latest.current;
    void refresh(chatSignal());
  }, [accepted]);

  const start = useCallback(
    async (place: Place) => {
      const { request, requestTimeoutMs, chatSignal, setMessages, refresh, onStart, onRefused } = latest.current;
      const key = keyOf(place);
      const own = pressed.current;
      if (own.has(key)) return;
      own.add(key);
      setPressedShown(new Set(own));
      onStart();
      const signal = chatSignal();
      try {
        const response = await fetchWithDeadline(
          request,
          `${chatUrl}/messages/${encodeURIComponent(place.messageId)}/image-retry`,
          { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ toolCallId: place.toolCallId, number: place.number }) },
          { timeoutMs: requestTimeoutMs(), wholeBody: true },
        );
        const answer = response.ok ? ((await response.json()) as { status?: string }) : undefined;
        if (signal.aborted) return;
        if (answer && answer.status !== "ready") {
          setMessages((current) => withRunningRetry(current, place));
          setAccepted((count) => count + 1);
          return;
        }
        if (!response.ok) await onRefused(response);
      } catch {
        // Связь пропала: дошло ли нажатие, скажет история.
      } finally {
        own.delete(key);
        if (!signal.aborted) setPressedShown(new Set(own));
      }
      if (!signal.aborted) await refresh(signal);
    },
    [chatUrl],
  );

  const running = supported ? messages.flatMap((message) => (message.metadata?.imageRetries ?? []).filter((retry) => retry.state === "running").map((retry) => ({ ...retry, messageId: message.id }))) : [];
  const runningKeys = running.map(keyOf).join();
  // Поток открыт — история перечитывается, только когда вышел срок повтора: упавший сервер об итоге не скажет.
  const readEveryMs = eventsOpen ? Math.max(0, ...running.map((retry) => retry.expiresAfterMs ?? 0)) : POLL_MS;
  useEffect(() => {
    if (runningKeys === "" || readEveryMs === 0) return;
    const { chatSignal, refresh } = latest.current;
    const signal = chatSignal();
    let reading = false;
    const timer = setInterval(() => {
      if (reading || signal.aborted) return;
      reading = true;
      void refresh(signal).finally(() => (reading = false));
    }, readEveryMs);
    return () => clearInterval(timer);
  }, [runningKeys, readEveryMs, chatUrl]);

  return useMemo(() => {
    if (!supported) return undefined;
    return (message, part) => {
      if (message.id === unfinishedAnswerId) return undefined;
      const status = message.metadata?.status;
      if (status === "streaming" || status === "awaiting_approval" || message.metadata?.outcomeUnknown) return undefined;
      // Вызов не дописан моделью: описания картинки целиком нет, рисовать нечего.
      if (part.state === "output-error" && part.errorText === stoppedToolCallReasons.unwritten) return undefined;
      const { toolCallId } = part;
      const known = (message.metadata?.imageRetries ?? []).filter((retry) => retry.toolCallId === toolCallId);
      const pressedHere = [...pressedShown].map((key) => JSON.parse(key) as [string, string, number]).filter(([messageId, callId]) => messageId === message.id && callId === toolCallId);
      const places: ImageRetryOfCall["places"] = [
        ...known.filter((retry) => !pressedHere.some(([, , number]) => number === retry.number)),
        ...pressedHere.map(([, , number]) => ({ number, state: "running" as const })),
      ];
      const toolName = getToolName(part);
      const limit = maxImagesPerAnswer !== undefined && { maxImages: maxImagesPerAnswer, calls: message.parts.filter(isToolUIPart).filter((other) => getToolName(other) === toolName) };
      return { places, ...(limit && { limit }), ...(allowed && { start: (number: number) => void start({ messageId: message.id, toolCallId, number }) }) };
    };
  }, [supported, maxImagesPerAnswer, allowed, unfinishedAnswerId, pressedShown, start]);
}

/** Сервер принял повтор: место рисуется, пока история не скажет иначе. */
function withRunningRetry(messages: AgentChatMessage[], { messageId, toolCallId, number }: Place): AgentChatMessage[] {
  return messages.map((message) => {
    if (message.id !== messageId) return message;
    // Событие о начале успело раньше ответа на нажатие: в истории уже есть и срок повтора.
    if (message.metadata?.imageRetries?.some((retry) => retry.state === "running" && retry.toolCallId === toolCallId && retry.number === number)) return message;
    const others = (message.metadata?.imageRetries ?? []).filter((retry) => retry.toolCallId !== toolCallId || retry.number !== number);
    const retry: ImageRetryView = { toolCallId, number, state: "running" };
    return { ...message, metadata: { ...message.metadata, imageRetries: [...others, retry] } } as AgentChatMessage;
  });
}
