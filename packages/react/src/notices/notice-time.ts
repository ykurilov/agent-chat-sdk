/** Время события из служебного сообщения; не время — `undefined`. */
export const noticeTimeOf = (at: unknown): string | undefined => (typeof at === "string" && !Number.isNaN(Date.parse(at)) ? at : undefined);

/**
 * Время уведомления словами, по часам человека: сегодня — «14:32», раньше — «5 окт., 14:32», в другом году — ещё и год.
 * `locale` — язык словаря (`useChatLabels().locale`), по умолчанию русский. Не время — пустая строка.
 */
export function noticeTimeText(at: string, { locale = "ru", now = new Date() }: { locale?: string; now?: Date } = {}): string {
  const moment = new Date(at);
  if (Number.isNaN(moment.getTime())) return "";
  const sameYear = moment.getFullYear() === now.getFullYear();
  const today = sameYear && moment.getMonth() === now.getMonth() && moment.getDate() === now.getDate();
  const options: Intl.DateTimeFormatOptions = {
    hour: "2-digit",
    minute: "2-digit",
    ...(!today && { day: "numeric", month: "short", ...(!sameYear && { year: "numeric" }) }),
  };
  try {
    return new Intl.DateTimeFormat(locale, options).format(moment);
  } catch {
    // Язык словаря задаёт приложение: неизвестный браузеру чат не роняет.
    return new Intl.DateTimeFormat("ru", options).format(moment);
  }
}
