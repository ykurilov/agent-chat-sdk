/** Подписи полей входа: ключ поля → название для человека. Собирает сервер из описания инструмента. */
export type FieldLabels = Readonly<Record<string, string>>;

/** Подписи с сервера; чужая форма отбрасывается, пусто — `undefined`. */
export function readFieldLabels(value: unknown): FieldLabels | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const labels = Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === "string" && entry[1] !== "");
  return labels.length > 0 ? Object.fromEntries(labels) : undefined;
}

/** Как назвать поле человеку: подпись, а без неё — сам ключ. */
export const fieldNameOf = (field: string, labels: FieldLabels | undefined): string => (labels && Object.hasOwn(labels, field) ? labels[field]! : field);
