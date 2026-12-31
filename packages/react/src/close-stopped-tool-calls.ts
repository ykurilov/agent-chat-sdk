import type { AgentChatMessage, AnswerStatus } from "./chat-types";
import { stoppedToolCallReasons } from "./labels";

type MessagePart = AgentChatMessage["parts"][number];

/*
 * После «Стопа» сервер закрывает вызовы без результата и сохраняет так ответ (core: `closeHangingToolCalls` и
 * `denyPendingApprovals`). Экран делает то же сразу, не дожидаясь перезагрузки: те же состояния и те же тексты.
 */

interface ToolPartView {
  state?: string;
  preliminary?: boolean;
  approval?: { id?: string; approved?: boolean; reason?: string };
  output?: unknown;
}

const isToolPart = (part: MessagePart) => part.type.startsWith("tool-") || part.type === "dynamic-tool";

/**
 * Вызовы без окончательного результата закрыты: запущенные — ошибкой, ждавшие ответа человека или уже разрешённые — отказом
 * (у разрешённого — «результат неизвестен», у отклонённого — причина человека). Остальное не тронуто.
 */
export function closeStoppedToolCalls(parts: readonly MessagePart[]): MessagePart[] {
  return parts.map((part) => {
    if (!isToolPart(part)) return part;
    const { state, preliminary, approval } = part as ToolPartView;
    if ((state === "approval-requested" || state === "approval-responded") && approval?.id) {
      const reason =
        approval.approved === false && approval.reason
          ? approval.reason
          : approval.approved
            ? stoppedToolCallReasons.resultUnknown
            : stoppedToolCallReasons.interrupted;
      return { ...part, state: "output-denied", approval: { id: approval.id, approved: false, reason } } as MessagePart;
    }
    if (state === "input-available" || (state === "output-available" && preliminary === true)) {
      const { output: _output, preliminary: _preliminary, ...rest } = part as MessagePart & { output?: unknown; preliminary?: boolean };
      return { ...rest, state: "output-error", errorText: stoppedToolCallReasons.hanging } as MessagePart;
    }
    return part;
  });
}

/** Есть вызов, чей итог сервер мог сохранить уже после «Стопа»: запущен или разрешён человеком. */
export function hasUnfinishedToolCall(parts: readonly MessagePart[]): boolean {
  return parts.some((part) => {
    if (!isToolPart(part)) return false;
    const { state, preliminary, approval } = part as ToolPartView;
    return state === "input-available" || (state === "output-available" && preliminary === true) || (state === "approval-responded" && approval?.approved === true);
  });
}

/** Модель не дописала вход вызова. С ответом или решением человека это другое: вызов «в пути» (use-agent-chat.ts, «ВНИМАНИЕ»). */
function isUnwrittenCall(part: MessagePart): boolean {
  if (!isToolPart(part)) return false;
  const { state, output, approval } = part as ToolPartView;
  return state === "input-streaming" && output === undefined && approval === undefined;
}

/**
 * Части ответа для показа: в законченном ответе ни один вызов не «выполняется». Недописанный вызов сервер так и хранит
 * (`input-streaming`): модели он не уходит, а «Повторить» пишет его заново — поэтому закрыт он только на экране, и
 * старые сохранённые чаты показываются верно без правки истории. У остановленного и сорвавшегося ответа закрыты и
 * запущенные вызовы, как на сервере: вкладка, где «Стоп» не нажимали, закрывающих кусков не получает.
 *
 * Итог ответа неизвестен (связь пропала, страница вернулась из кэша браузера) — ничего не закрыто: сервер мог дописать
 * вызов и запустить его, а «не запускался» подтолкнуло бы человека заказать и оплатить то же самое ещё раз.
 */
export function partsForDisplay({ parts, metadata }: AgentChatMessage, status: AnswerStatus): readonly MessagePart[] {
  if (status === "streaming" || status === "awaiting_approval") return parts;
  if (metadata?.status === undefined || metadata.outcomeUnknown) return parts;
  const ended = status === "stopped" || status === "error" ? closeStoppedToolCalls(parts) : parts;
  return ended.map((part) => (isUnwrittenCall(part) ? ({ ...part, state: "output-error", errorText: stoppedToolCallReasons.unwritten } as MessagePart) : part));
}
