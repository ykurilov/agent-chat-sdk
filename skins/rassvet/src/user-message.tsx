import type { ChatSkin } from "@ykurilov/agent-chat-react";
import { useChatLabels } from "@ykurilov/agent-chat-react";
import { MessageEdit, MyMessage } from "@ykurilov/rassvet";
import type { ComponentProps } from "react";
import { versionsOf } from "./versions";

/** Сообщение человека: слова, файлы, варианты и правка — деталь `MyMessage` пакета. */
export function RassvetUserMessage({ text, attachments, branches, onEdit, pending }: ComponentProps<ChatSkin["UserMessage"]>) {
  const labels = useChatLabels();
  return (
    <>
      <MyMessage
        text={text}
        {...(attachments && {
          files: attachments.items.map(({ name, url, kind, caption, onOpen }) => ({
            name,
            to: url,
            picture: kind === "image",
            ...(caption && { about: caption }),
            ...(onOpen && { onOpen }),
          })),
        })}
        {...(branches && { versions: versionsOf(branches) })}
        {...(onEdit && { onEdit })}
      />
      {/* Временно до п.15. */}
      {pending && (
        <p data-steering-pending="" className="rassvet-hint rassvet-mine-note">
          {labels.steeringPending}
        </p>
      )}
    </>
  );
}

/** Договор требует эту часть, но варианты рисуют сами `Reply` и `MyMessage` по `branches`: готовый элемент скин не ставит. */
export const RassvetBranchSwitcher: ChatSkin["BranchSwitcher"] = () => null;

/** Правка на месте сообщения: деталь `MessageEdit` пакета. Файлы при правке остаются как были. */
export function RassvetMessageEditor({ value, onValueChange, onSave, onCancel, canSave, error, attachments }: ComponentProps<ChatSkin["MessageEditor"]>) {
  return (
    <MessageEdit
      value={value}
      onChange={onValueChange}
      onSave={onSave}
      onCancel={onCancel}
      ready={canSave}
      {...(attachments && { files: attachments.items.map(({ id, name, kind, url }) => ({ id, name, ...(kind === "image" && { src: url }) })) })}
      {...(error && { fault: error })}
    />
  );
}
