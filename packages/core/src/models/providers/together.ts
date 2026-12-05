import { createTogetherAI } from "@ai-sdk/togetherai";
import type { ProviderConnection, ProviderDescription, ProviderOptionsByProvider } from "../model-catalog";
import { providerFailover } from "./proxy-failover";
import { checkedConnection, connectable, connectionField, hiddenField, silenceField } from "./provider-connection";
import { isDeepSeekFlash1017 } from "./deepseek-effort";
import { sdkReasoningRequest } from "./sdk-reasoning";
import { withToolResultImages } from "./tool-result-images";

/**
 * Together AI (`api.together.xyz`), совместим с OpenAI.
 * - Рассуждения приходят полем `reasoning_content` (и в потоке, и целым ответом); пакет провайдера
 *   читает его как рассуждение и возвращает модели в том же поле.
 * - Сила рассуждений идёт через общий reasoning; Flash1017 max — через reasoningEffort, без понижения до xhigh.
 * - Кэш начала запроса Together ведёт сам, ключа кэша и привязки к сессии у него нет.
 *   Кэшируется неизменный префикс, поэтому инструкция и инструменты идут первыми.
 *   Прочитанное из кэша приходит в `usage.prompt_tokens_details.cached_tokens`.
 * - Модели «только для выделенного сервера» (в каталоге у них нулевая цена) по обычному ключу не вызываются.
 * - Обрезку хвоста (`sampling.minP` модели) принимает полем `min_p`; пакет провайдера читает опции под ключом
 *   `togetherai` и кладёт незнакомые поля в тело запроса.
 * - Через прокси (`baseURL`, `headers`) идут все запросы провайдера.
 */
export function createTogetherProvider(connectionOptions: ProviderConnection = {}): ProviderDescription {
  const connection = checkedConnection("Together AI", connectionOptions);
  const failover = providerFailover("Together AI", { ...connection, fallback: connectionOptions.fallback }, "https://api.together.xyz/v1");
  return connectable({
    id: "together",
    displayName: "Together AI",
    apiKeyEnv: "TOGETHER_API_KEY",
    createLanguageModel: (providerModelId, apiKey, options) =>
      createTogetherAI({ apiKey, fetch: withToolResultImages(failover.via(options?.fetch, options)), ...connection })(providerModelId),
    reasoningRequest: (level, { providerModelId }) => level === "max" && isDeepSeekFlash1017(providerModelId)
      ? { providerOptions: { togetherai: { reasoningEffort: "max" } } }
      : sdkReasoningRequest(level),
    samplingRequest: ({ minP }): ProviderOptionsByProvider => (minP === undefined ? {} : { togetherai: { min_p: minP } }),
    requestOptions: () => ({}),
    toolResultImages: true,
    ...connectionField(connection, failover.fallback),
    ...silenceField("Together AI", connectionOptions),
    ...hiddenField("Together AI", connectionOptions),
  }, (next) => createTogetherProvider(next));
}

export const togetherProvider: ProviderDescription = createTogetherProvider();
