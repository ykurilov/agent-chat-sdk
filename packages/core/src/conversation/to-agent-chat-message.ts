import { answerEditOf, withoutAnswerEdit } from "./answer-edit-record";
import { answerReasoningOf, withoutAnswerReasoning } from "./answer-reasoning";
import { imageRetryViewsOf, withoutImageRetries } from "../image-retry/image-retry";
import { thoughtTitlesOfParts } from "../thought-titles/thought-title-parts";
import type { AgentChatMessage, StoredMessage, TokenUsage } from "./types";

/** Сообщение из хранилища в вид, который принимают SDK модели и клиент. */
export function toAgentChatMessage(message: StoredMessage): AgentChatMessage {
  if (message.role === "user") return { id: message.id, role: "user", parts: message.parts };
  // Шаги идущего хода с провайдерами нужны только восстановлению на сервере, экрану — нет.
  const { pendingSteps: _steps, ...usage } = message.usage ?? {};
  // Заголовки раздумий лежат в частях рассуждения: экран читает их из метаданных, как длительности.
  const answerEdit = answerEditOf(message.parts);
  const reasoningLevel = answerReasoningOf(message.parts);
  const thoughtTitles = thoughtTitlesOfParts(message.parts);
  const imageRetries = imageRetryViewsOf(message.parts);
  return {
    id: message.id,
    role: "assistant",
    parts: withoutImageRetries(withoutAnswerEdit(withoutAnswerReasoning(message.parts))),
    metadata: {
      status: message.status,
      ...(answerEdit && { answerEdit: { sourceMessageId: answerEdit.sourceMessageId, editedAt: answerEdit.editedAt } }),
      ...(reasoningLevel !== undefined && { reasoningLevel }),
      reasoningDurationsMs: message.reasoningDurationsMs,
      ...(Object.keys(thoughtTitles).length > 0 && { thoughtTitles }),
      ...(imageRetries.length > 0 && { imageRetries }),
      ...(message.modelId && { modelId: message.modelId }),
      ...(message.providerId && { providerId: message.providerId }),
      ...(message.usage && { usage: usage as TokenUsage }),
      ...(message.error && { error: message.error }),
      ...(message.voiceCut && { voiceCut: message.voiceCut }),
    },
  };
}
