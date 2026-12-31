import { asSchema } from "ai";
import type { ToolSet } from "ai";

/**
 * Названия полей входа для человека: ключ поля → подпись («folder» → «Папка»). Приложение задаёт их в описании
 * инструмента: `metadata: { fieldLabels: { folder: "Папка" } }` или `title` свойства схемы. AI SDK копирует `metadata`
 * в каждый вызов (`toolMetadata` части сообщения), модели она не уходит.
 */
export type FieldLabels = Record<string, string>;

const FIELD_LABELS_KEY = "fieldLabels";
/** Подпись поля — короткое название; длиннее обрезается: её может прислать и чужой сервис (MCP). */
const LABEL_MAX_LENGTH = 80;

type ToolView = { inputSchema?: Parameters<typeof asSchema>[0]; metadata?: Record<string, unknown>; needsApproval?: unknown };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function cleanLabels(entries: Iterable<[string, unknown]>): Array<[string, string]> {
  const labels: Array<[string, string]> = [];
  for (const [field, value] of entries) {
    const label = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
    if (label) labels.push([field, label.length > LABEL_MAX_LENGTH ? `${label.slice(0, LABEL_MAX_LENGTH - 1)}…` : label]);
  }
  return labels;
}

/** `title` свойств верхнего уровня. `description` не подходит: это указание модели, а не название для человека. */
async function schemaTitles(tool: ToolView): Promise<Array<[string, unknown]>> {
  if (!tool.inputSchema) return [];
  try {
    const { properties } = (await asSchema(tool.inputSchema).jsonSchema) as { properties?: unknown };
    return isRecord(properties) ? Object.entries(properties).map(([field, schema]) => [field, isRecord(schema) ? schema.title : undefined]) : [];
  } catch {
    // О негодной схеме скажет сам запрос к модели; просьбе хватит ключей.
    return [];
  }
}

/** Одинаковые подписи и подпись, совпавшая с ключом другого поля, — с ключом в скобках: иначе строки просьбы не различить. */
function distinctLabels(labels: FieldLabels, schemaFields: readonly string[]): FieldLabels {
  const same = (one: string, other: string) => one.toLowerCase() === other.toLowerCase();
  const fields = [...new Set([...schemaFields, ...Object.keys(labels)])];
  const ambiguous = (field: string, label: string) => fields.some((other) => other !== field && (same(label, other) || same(label, labels[other] ?? "")));
  return Object.fromEntries(Object.entries(labels).map(([field, label]) => [field, ambiguous(field, label) ? `${label} (${field})` : label]));
}

/** Подписи полей из `metadata` инструмента; нет — `undefined`. */
export function fieldLabelsOf(tool: unknown): FieldLabels | undefined {
  const labels = (tool as ToolView | undefined)?.metadata?.[FIELD_LABELS_KEY];
  return isRecord(labels) ? (labels as FieldLabels) : undefined;
}

/**
 * Инструменты, которые могут просить разрешения, — с собранными подписями полей в `metadata.fieldLabels`: заданные явно
 * важнее `title` схемы. Остальные инструменты и сам набор без таких инструментов — как есть.
 */
export async function withFieldLabels(tools: ToolSet | undefined): Promise<ToolSet | undefined> {
  if (!tools) return tools;
  const asking = Object.entries(tools).filter(([, tool]) => Boolean((tool as ToolView).needsApproval));
  if (asking.length === 0) return tools;
  const labelled: ToolSet = { ...tools };
  for (const [name, tool] of asking) {
    const view = tool as ToolView;
    const { [FIELD_LABELS_KEY]: given, ...metadata } = view.metadata ?? {};
    const titles = await schemaTitles(view);
    const labels = distinctLabels(
      Object.fromEntries([...cleanLabels(titles), ...cleanLabels(isRecord(given) ? Object.entries(given) : [])]),
      titles.map(([field]) => field),
    );
    if (Object.keys(labels).length > 0) labelled[name] = { ...tool, metadata: { ...metadata, [FIELD_LABELS_KEY]: labels } } as ToolSet[string];
    else if (given !== undefined) labelled[name] = { ...tool, metadata } as ToolSet[string];
  }
  return labelled;
}
