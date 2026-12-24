import { parseRecognitionConfig, RecognitionConfigError } from "./recognition-config";
import type { RecognitionConfig } from "./recognition-config";

/** Настройки одни на всех или функция приложения: зовётся на каждое соединение, `null` — распознавать нечем. */
export type RecognitionSource =
  | RecognitionConfig
  | ((input: { user: { id: string }; request: Request }) => RecognitionConfig | null | Promise<RecognitionConfig | null>);

/** Настройки для одного соединения. Нет их, негодные или функция упала — `null` и строка в журнал без секретов. */
export function createRecognitionResolver(source: RecognitionSource, logError: (message: string) => void) {
  if (typeof source !== "function") {
    const config = parseRecognitionConfig(source);
    return () => config;
  }
  return async (input: { user: { id: string }; request: Request }): Promise<RecognitionConfig | null> => {
    try {
      const config = await source(input);
      if (config) return parseRecognitionConfig(config);
      logError("Голос: функция recognition не дала настроек сервиса, диктовка недоступна");
    } catch (error) {
      // Текст чужой ошибки не пишем: в нём мог бы оказаться ключ.
      logError(
        error instanceof RecognitionConfigError
          ? `Голос: негодные настройки сервиса, диктовка недоступна: ${error.message}`
          : `Голос: функция recognition не сработала (${error instanceof Error ? error.name : typeof error}), диктовка недоступна`,
      );
    }
    return null;
  };
}
