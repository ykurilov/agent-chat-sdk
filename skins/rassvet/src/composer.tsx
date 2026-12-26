import type { ChatSkin, ComposerAttachmentItem, ModelChoiceView } from "@ykurilov/agent-chat-react";
import { useChatLabels } from "@ykurilov/agent-chat-react";
import { Button, MessageField } from "@ykurilov/rassvet";
import type { FieldFile, MessageFieldProps, ModelChoiceData, TalkLineData } from "@ykurilov/rassvet";
import type { ComponentProps } from "react";

type ComposerProps = ComponentProps<ChatSkin["Composer"]>;

/** Поле ввода: деталь `MessageField` пакета со «Стоп», файлами и строкой над полем. */
export function RassvetComposer({
  value,
  onValueChange,
  onSubmit,
  canSubmit,
  busy,
  canSteer,
  pendingSend,
  onStop,
  modelChoice,
  attachments,
  voice,
  actions,
  sendingBlocked = false,
  sendingBlockedReasonId,
}: ComposerProps) {
  const labels = useChatLabels();
  const canPress = (busy ? canSteer : canSubmit) === true && !sendingBlocked && !pendingSend;
  const lines = linesOf({ attachments, pendingSend, modelChoice, voice }, labels);
  return (
    <div className="rassvet-composer">
      <MessageField
        value={value}
        onChange={onValueChange}
        onSend={onSubmit}
        ready={canPress}
        hint={labels.composerPlaceholder}
        works={busy}
        onStop={onStop}
        line={lines}
        {...(sendingBlocked && { closed: { ...(sendingBlockedReasonId && { why: sendingBlockedReasonId }) } })}
        {...filesOf(attachments)}
        {...(voice && { mic: { on: voice.state !== "idle", onPress: voice.onToggle } })}
        {...(modelChoice && { model: modelData(modelChoice) })}
      />
      {/* Отмена ожидания — временно до п.8, действия приложения — до п.11. */}
      {(pendingSend || actions) && (
        <div className="rassvet-row">
          {pendingSend && <Button look="quiet" name={labels.sendAfterUpload.cancel} onPress={pendingSend.onCancel} />}
          {actions}
        </div>
      )}
    </div>
  );
}

/** Всё, что поле хочет сказать, по важности. Состояния голоса словами — временно до п.9: кнопка знает только «слушает» и «нет». */
function linesOf({ attachments, pendingSend, modelChoice, voice }: Pick<ComposerProps, "attachments" | "pendingSend" | "modelChoice" | "voice">, labels: ReturnType<typeof useChatLabels>): TalkLineData[] {
  const refused = (text: string): TalkLineData => ({ about: "refused", text });
  const voiceNote = voice && (voice.polishing ? labels.voicePolishing : voice.state === "connecting" ? labels.voiceConnecting : "");
  return [
    ...(attachments?.notice ? [refused(attachments.notice)] : []),
    ...(pendingSend ? [{ about: "waits" as const, text: labels.sendAfterUpload.waiting }] : []),
    ...(modelChoice?.error ? [refused(modelChoice.error)] : []),
    ...(voice?.error ? [refused(voice.error)] : voiceNote ? [{ about: "note" as const, text: voiceNote }] : []),
  ];
}

/** Поле берёт или файлы, или картинки: тип детали не принимает «может быть, файлы» одним необязательным свойством. */
function filesOf(attachments: ComposerProps["attachments"]): { files: NonNullable<MessageFieldProps["files"]> } | { files?: undefined } {
  if (!attachments) return {};
  const { items, onAddFiles, accept, onRemove } = attachments;
  return { files: { list: items.map((item) => fieldFile(item, onRemove)), onAdd: onAddFiles, accepts: accept } };
}

const fieldStates = { uploading: "loading", error: "failed", ready: undefined } as const;

function fieldFile({ id, name, kind, previewUrl, status, progress, onRetry }: ComposerAttachmentItem, onRemove: (id: string) => void): FieldFile {
  const state = fieldStates[status];
  return {
    id,
    name,
    ...(kind === "image" && previewUrl && { src: previewUrl }),
    ...(state && { state }),
    ...(progress !== undefined && { share: progress }),
    ...(onRetry && { onRetry }),
    onRemove: () => onRemove(id),
  };
}

/** Модели всех сервисов одним списком: деталь различает их по одному имени. */
const modelKey = (providerId: string, modelId: string) => `${providerId}\u0000${modelId}`;

function modelData({ providers, current, onChange, reasoningLevels, reasoning, onReasoningChange, error }: ModelChoiceView): ModelChoiceData {
  // Пустой выбор — модель ещё не известна: поле попросит выбрать.
  const currentKey = current.modelId === "" ? "" : modelKey(current.providerId, current.modelId);
  // Деталь показывает уровни, если их от двух до семи: семь — все, что есть в SDK. Договор отдаёт уровни только выбранной модели.
  const levels = reasoningLevels.length >= 2 ? reasoningLevels.map(({ id, name }) => ({ id, name, note: "" })) : [];
  const models = providers.flatMap((provider) =>
    provider.models.map((model) => {
      const id = modelKey(provider.id, model.id);
      return {
        id,
        name: providers.length > 1 ? `${model.name} · ${provider.name}` : model.name,
        note: model.description ?? "",
        ...(id === currentKey && levels.length > 0 && { levels: levels.map((level) => level.id) }),
      };
    }),
  );
  // Текущей модели нет в списке: без своей строки поле просило бы выбрать модель, хотя она есть.
  if (currentKey && models.length > 0 && !models.some((model) => model.id === currentKey)) models.unshift({ id: currentKey, name: current.modelId, note: "" });
  return {
    models,
    levels,
    model: currentKey,
    level: reasoning,
    loads: models.length === 0 && !error,
    onChoose: (next) => {
      if (next.model !== currentKey) {
        const [providerId = "", modelId = ""] = next.model.split("\u0000");
        onChange({ providerId, modelId });
      } else if (next.level !== undefined && next.level !== reasoning) {
        onReasoningChange(next.level);
      }
    },
  };
}
