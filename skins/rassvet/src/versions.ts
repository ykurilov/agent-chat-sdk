import type { BranchesView } from "@ykurilov/agent-chat-react";
import type { Versions } from "@ykurilov/rassvet";

/** Варианты сообщения: договор скина 43 → переключатель деталей `Reply` и `MyMessage`. */
export const versionsOf = ({ position, ...rest }: BranchesView): Versions => ({ at: position, ...rest });
