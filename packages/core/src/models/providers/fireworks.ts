import { createFireworks } from "@ai-sdk/fireworks";
import type { ProviderConnection, ProviderDescription } from "../model-catalog";
import { providerFailover } from "./proxy-failover";
import { checkedConnection, connectable, connectionField, hiddenField, silenceField } from "./provider-connection";
import { isDeepSeekFlash1017 } from "./deepseek-effort";
import { sdkReasoningRequest } from "./sdk-reasoning";
import { withToolResultImages } from "./tool-result-images";
import { sessionHeaderValue } from "./session-header";

/** Fireworks напрямую или через прокси (`baseURL`, `headers`): все запросы провайдера идут по этому подключению. */
export function createFireworksProvider(connectionOptions: ProviderConnection = {}): ProviderDescription {
  const connection = checkedConnection("Fireworks", connectionOptions);
  const failover = providerFailover("Fireworks", { ...connection, fallback: connectionOptions.fallback }, "https://api.fireworks.ai/inference/v1");
  return connectable({
    id: "fireworks",
    displayName: "Fireworks",
    apiKeyEnv: "FIREWORKS_API_KEY",
    createLanguageModel: (providerModelId, apiKey, options) =>
      createFireworks({ apiKey, fetch: withToolResultImages(failover.via(options?.fetch, options)), ...connection })(providerModelId),
    reasoningRequest: (level, { providerModelId }) => level === "max" && isDeepSeekFlash1017(providerModelId)
      ? { providerOptions: { fireworks: { reasoningEffort: "max" } } }
      : sdkReasoningRequest(level),
    requestOptions: ({ chatId }) => ({
      providerOptions: {
        fireworks: { promptCacheKey: chatId, reasoningHistory: "preserved" },
      },
      headers: { "x-session-affinity": sessionHeaderValue(chatId) },
    }),
    toolResultImages: true,
    ...connectionField(connection, failover.fallback),
    ...silenceField("Fireworks", connectionOptions),
    ...hiddenField("Fireworks", connectionOptions),
  }, (next) => createFireworksProvider(next));
}

export const fireworksProvider: ProviderDescription = createFireworksProvider();
