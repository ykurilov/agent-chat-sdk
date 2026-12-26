import type { StepIcon } from "@ykurilov/agent-chat-react";
import type { IconName } from "@ykurilov/rassvet";

const icons: Record<string, IconName> = {
  thinking: "sparkles",
  read: "file",
  edit: "edit",
  search: "search",
  web: "search",
  skill: "book",
  image: "pictures",
  video: "film",
  check: "check",
  snapshot: "frame",
  helper: "people",
  task: "clock",
  memory: "pin",
};

/** Вид шага → значок пакета. Своего у запуска, подключений и инструментов приложения нет: общий. */
export const stepIcon = (icon: StepIcon): IconName => icons[icon] ?? "sliders";
