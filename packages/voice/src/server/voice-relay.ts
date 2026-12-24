import { SpendingLimitReachedError } from "@ykurilov/agent-chat-core";
import { RELAY_CLOSE } from "../relay-close";
import type { SonioxContext } from "../soniox-messages";
import { DEFAULT_POLISH_RATE_LIMIT, createAccessGuard, createRateLimiter, refusal, resolveMainKey } from "./access";
import type { AccessOptions, AccessRefusalDecision, RateLimit } from "./access";
import { acceptedLanguageHints } from "./language-hints";
import { assertPlatformWebSocket } from "./platform-websocket";
import { createTextPolisher, polishesThroughChat } from "./polish";
import type { PolishOptions, RecordPolishUsage } from "./polish";
import { openRecognition } from "./recognition/open-recognition";
import { parseRecognitionConfig } from "./recognition/recognition-config";
import type { RecognitionConfig } from "./recognition/recognition-config";
import type { AudioFormat, RecognitionCloseReason, RecognitionReady, RecognitionSession } from "./recognition/recognition-session";
import { createRecognitionResolver } from "./recognition/recognition-source";
import type { RecognitionSource } from "./recognition/recognition-source";
import type { UpstreamSocket } from "./soniox-session";
import { assertVoiceSpending, createRecognitionMeter, spendingChatId, VOICE_CHAT_FALLBACK } from "./voice-spending";
import type { VoiceSpending } from "./voice-spending";

export { RELAY_CLOSE };

export interface VoiceRelayOptions {
  /** Тот же вход, что у чата: нет пользователя — соединение не принимается. */
  resolveUser: AccessOptions["resolveUser"];
  /**
   * Сервис распознавания: Soniox, ElevenLabs или любой OpenAI-совместимый, у каждого свои ключ, адрес, заголовки и цена.
   * Функция зовётся на каждое соединение, поэтому настройки меняются без перезапуска; `null` — «сервис недоступен».
   * Не задано — Soniox по полям ниже (`apiKey`, `env`, `websocketUrl`, `upstreamHeaders`, `model`); задано — они не читаются.
   */
  recognition?: RecognitionSource;
  /** Главный ключ Soniox. Не задан — `env.SONIOX_API_KEY`. Дальше сервера он не уходит. */
  apiKey?: string;
  env?: Record<string, string | undefined>;
  /** Адрес WebSocket Soniox, к которому подключается сервер. С российского сервера — адрес прокси. */
  websocketUrl?: string;
  /** Заголовки к соединению с Soniox (например, `X-Proxy-Token` прокси). */
  upstreamHeaders?: Record<string, string>;
  model?: string;
  /** Подсказка языка по умолчанию (`["ru"]`). Браузер может прислать свою на каждую запись (`language_hints` в приветствии). */
  languageHints?: string[];
  /**
   * Какие языки браузер может назвать сам, например `["ru", "en"]`. Не задано — любой код языка из двух-трёх букв.
   * Чужое или негодное отбрасывается; ничего не осталось — подсказка сервера (`languageHints`).
   */
  allowedLanguageHints?: string[];
  /** Подсказка темы и терминов: понимает только Soniox. */
  context?: SonioxContext;
  /** Самая долгая диктовка, секунд. По умолчанию 300. */
  maxSessionSeconds?: number;
  /** Сколько ждать соединения с сервисом распознавания, мс. По умолчанию 10 000. */
  upstreamConnectTimeoutMs?: number;
  /** Сколько ждать приветствия браузера после подъёма, мс. Молчит дольше — закрытие 4400, место пользователя свободно. По умолчанию 10 000. */
  helloTimeoutMs?: number;
  /**
   * Предел одного сообщения браузера, байты. Больше — закрытие 1009 («слишком длинно»). По умолчанию 1 МиБ.
   * Проверяет сам ретранслятор, поэтому предел одинаков у Hono и у `createVoiceUpgrade` (тот режет ещё и на входе).
   */
  maxFrameBytes?: number;
  /**
   * Чистка надиктованного текста моделью после «стоп» (убрать «э-э» и повторы, расставить знаки). Не задана — чистки нет.
   * Сервер сам копит распознанный текст и сам зовёт модель: ключ модели и текст дальше сервера не уходят.
   * Расход чистки идёт в журнал и лимиты видом `voice_polish`: через `askModel` службы чата — всегда, у Together (с `pricing`)
   * и у своей чистки (с `usage`) — вместе с `spending`.
   */
  polish?: PolishOptions;
  /** Учёт расходов: проверка лимита до диктовки, секунды звука (`voice_input`) и чистка (`voice_polish`) в журнал. */
  spending?: VoiceSpending;
  /** Сколько сессий диктовки один пользователь может начать за окно. По умолчанию 10 в минуту; `false` — без ограничения. */
  rateLimit?: RateLimit | false;
  /**
   * Сколько чисток текста моделью один пользователь может получить за окно. По умолчанию 6 в минуту; `false` — без ограничения.
   * Не зависит от `rateLimit`. Сверх лимита текст остаётся как распознан, без ошибки.
   */
  polishRateLimit?: RateLimit | false;
  /** Сколько соединений одновременно может держать один пользователь. По умолчанию 2; `false` — без ограничения. */
  maxConnectionsPerUser?: number | false;
  /**
   * Чужие страницы, которым можно пользоваться голосом с куками человека, например `["https://school.getcourse.ru"]`.
   * Своя страница проходит всегда; запрос с чужой — ответ 403 `forbidden_origin`. Запрос не из браузера проходит.
   */
  allowedOrigins?: string[];
  now?: () => number;
  logError?: (message: string) => void;
  /** Как соединиться с потоковым сервисом; по умолчанию WebSocket платформы (Node 22+) с заголовками. Для тестов. */
  connectUpstream?: (url: string, headers: Record<string, string>) => UpstreamSocket;
}

/** Соединение браузера с сервером приложения: как его отдаёт вебсокет вашего фреймворка. */
export interface RelayClientSocket {
  send(data: string): void;
  close(code: number, reason?: string): void;
}

export interface RelayConnection {
  /** Сообщение браузера: приветствие (текст JSON), кусок звука, `{"type":"finalize"}` или пустой текст — конец звука. */
  receive(data: string | ArrayBuffer | Uint8Array): void;
  /** Браузер закрыл соединение. */
  closed(): void;
}

/**
 * Допуск: человек и чат расхода — или отказ. У отказа с `closeCode` соединение нужно поднять и сразу закрыть этим кодом:
 * HTTP-ответ на подъём WebSocket браузер не видит, а код закрытия видит и показывает свою подпись. Без `closeCode`
 * (чужая страница) — только HTTP-ответ `refusal`.
 */
export type RelayAccess = { user: { id: string }; chatId: string } | AccessRefusalDecision;

export interface VoiceRelay {
  /** До подъёма WebSocket: допуск пользователя или готовый отказ (401, 402, 403, 429, 503). */
  authorize(request: Request): Promise<RelayAccess>;
  /** Соединение браузера принято: дальше звук идёт сервису распознавания, слова возвращаются. `user` — тот самый объект из `authorize`. `chatId` — из допуска, для учёта расходов. */
  accept(client: RelayClientSocket, user: { id: string }, chatId?: string): RelayConnection;
}

const DEFAULT_MAX_CONNECTIONS_PER_USER = 2;
const DEFAULT_HELLO_TIMEOUT_MS = 10_000;
/** Столько ждёт текст после «стоп» клиент, который не присылает `can_wait_text`. */
const OLD_CLIENT_STOP_WAIT_MS = 3_000;
/** Чистку старый клиент ждёт 7 секунд, дальше молча заканчивает: отказываем раньше, чтобы человек видел причину. */
const OLD_CLIENT_POLISH_WAIT_MS = 6_000;
const DEFAULT_MAX_FRAME_BYTES = 1024 * 1024;
const CLOSE_CODE_BY_REASON: Record<RecognitionCloseReason, number> = {
  finished: RELAY_CLOSE.normal,
  failed: RELAY_CLOSE.upstream,
  dropped: RELAY_CLOSE.upstream,
  time_limit: RELAY_CLOSE.timeLimit,
  too_long: RELAY_CLOSE.tooLong,
};

interface Hello {
  audio: AudioFormat;
  /** Язык человека, присланный браузером; ещё не проверен. */
  languageHints: unknown;
  /** Браузер умеет слать сырой звук, если сервер попросит. */
  canSendPcm: boolean;
  /** Браузер ждёт текст после «стоп» столько, сколько назовёт сервер. Старый клиент — только три секунды. */
  canWaitText: boolean;
}

/** Приветствие браузера: только известные форматы звука и подсказка языка, без чужих полей. */
function parseHello(text: string): Hello | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
  const { audio_format: format, sample_rate: sampleRate, num_channels: channels, language_hints: languageHints, can_send_pcm: pcmOffer, can_wait_text: waitOffer } = parsed as Record<string, unknown>;
  const known = { languageHints, canSendPcm: pcmOffer === true, canWaitText: waitOffer === true };
  if (format === "auto") return { audio: { audio_format: "auto" }, ...known };
  if (format === "pcm_s16le") {
    const validRate = typeof sampleRate === "number" && Number.isInteger(sampleRate) && sampleRate >= 8000 && sampleRate <= 48000;
    if (!validRate || (channels !== 1 && channels !== 2)) return null;
    return { audio: { audio_format: format, sample_rate: sampleRate, num_channels: channels }, ...known };
  }
  return null;
}

/** Команды браузера, кроме приветствия и конца звука: «закрепи всё сказанное» и «сырой звук не запустился». */
function isCommand(text: string, type: "finalize" | "pcm_unavailable"): boolean {
  try {
    const parsed = JSON.parse(text) as { type?: unknown };
    return typeof parsed === "object" && parsed !== null && Object.keys(parsed).length === 1 && parsed.type === type;
  } catch {
    return false;
  }
}

/**
 * Режим «звук через наш сервер» (contracts/voice.md): браузер шлёт звук по WebSocket на сервер приложения,
 * сервер отдаёт его сервису распознавания со своим ключом и возвращает слова. Нужен там, где браузер не достаёт до
 * сервиса (из России), потому что сервер ходит через прокси, и для любого сервиса, кроме Soniox. Фреймворк-независим: вебсокет поднимает приложение.
 */
export function createVoiceRelay(options: VoiceRelayOptions): VoiceRelay {
  if (!options.connectUpstream) assertPlatformWebSocket("Голосовому серверу (createVoiceRelay)");
  const logError = options.logError ?? ((message: string) => console.error(message));
  const now = options.now ?? Date.now;
  const maxSessionSeconds = options.maxSessionSeconds ?? 300;
  const defaultLanguageHints = options.languageHints ?? ["ru"];
  const { spending } = options;
  if (spending) assertVoiceSpending(spending);
  if (spending && options.polish && "provider" in options.polish && !options.polish.pricing) {
    throw new Error("Голос: с учётом расходов (spending) чистке Together нужна цена модели (polish.pricing), иначе её расход прошёл бы мимо лимитов");
  }
  const recordPolishUsage: RecordPolishUsage | undefined = spending
    ? (usage, payer) =>
        void spending.service
          .recordUsage({ ...payer, source: "voice_polish", modelId: usage.modelId, providerId: usage.providerId ?? "external", inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, cost: usage.costUsd })
          .catch((error: unknown) => logError(`Голос: не записан расход чистки: ${error instanceof Error ? error.message : String(error)}`))
    : undefined;
  const polisher = options.polish ? createTextPolisher(options.polish, logError, recordPolishUsage) : null;
  /** Лимит перед чисткой проверяет сам ретранслятор; `askModel` службы чата проверяет его сам. */
  const checksPolishLimit = Boolean(spending && options.polish && !polishesThroughChat(options.polish));
  const polishLimit = options.polishRateLimit === undefined ? DEFAULT_POLISH_RATE_LIMIT : options.polishRateLimit;
  const polishLimiter = polishLimit ? createRateLimiter(polishLimit, now) : null;
  const maxFrameBytes = options.maxFrameBytes ?? DEFAULT_MAX_FRAME_BYTES;
  const maxConnections = options.maxConnectionsPerUser === undefined ? DEFAULT_MAX_CONNECTIONS_PER_USER : options.maxConnectionsPerUser;
  /** Открытые соединения по пользователям: память процесса, как и остальное состояние модуля. */
  const openConnections = new Map<string, number>();
  const hasRoom = (userId: string) => maxConnections === false || (openConnections.get(userId) ?? 0) < maxConnections;
  /** Прежний вызов без `recognition`: Soniox по отдельным полям. */
  const sonioxFromOptions = (): RecognitionConfig | null => {
    const apiKey = resolveMainKey({ apiKey: options.apiKey, env: options.env, logError });
    if (!apiKey) return null;
    return {
      provider: "soniox",
      apiKey,
      ...(options.model !== undefined && { model: options.model }),
      ...(options.websocketUrl !== undefined && { url: options.websocketUrl }),
      ...(options.upstreamHeaders && { headers: options.upstreamHeaders }),
    };
  };
  // Постоянные настройки разбираем один раз: дальше в ходу только проверенные, без случайных пробелов у ключа.
  const recognition = options.recognition && typeof options.recognition !== "function" ? parseRecognitionConfig(options.recognition) : options.recognition;
  const resolveService = recognition ? createRecognitionResolver(recognition, logError) : sonioxFromOptions;
  /**
   * Настройки соединения между допуском и приёмом: лежат здесь, а не в ответе `authorize`, чтобы ключ не уходил наружу.
   * Нужны только функции: постоянные настройки у всех одни.
   */
  const admittedServices = new WeakMap<object, RecognitionConfig>();
  const serviceFor = (user: { id: string }): RecognitionConfig | null => {
    if (!recognition) return sonioxFromOptions();
    if (typeof recognition !== "function") return recognition;
    const service = admittedServices.get(user) ?? null;
    if (!service) logError("Голос: в accept передан не тот user, что вернул authorize; настройки сервиса неизвестны");
    return service;
  };
  const guard = createAccessGuard({
    resolveUser: options.resolveUser,
    allowedOrigins: options.allowedOrigins,
    resolveService,
    rateLimit: options.rateLimit,
    now: options.now,
    logError,
  });

  return {
    async authorize(request) {
      const access = await guard(request);
      if ("refusal" in access) return access;
      if (!hasRoom(access.user.id)) return { refusal: refusal(429, "rate_limited"), closeCode: RELAY_CLOSE.rateLimited };
      let chatId: string;
      try {
        chatId = await spendingChatId(request, access.user, spending);
        await spending?.service.assertWithinLimit(access.user.id, chatId);
      } catch (error) {
        if (error instanceof SpendingLimitReachedError) return { refusal: refusal(402, "spending_limit_reached"), closeCode: RELAY_CLOSE.limit };
        logError(`Голос: не удалось проверить лимит расходов: ${error instanceof Error ? error.message : String(error)}`);
        return { refusal: refusal(503, "service_unavailable"), closeCode: RELAY_CLOSE.upstream };
      }
      if (typeof recognition !== "function") return { user: access.user, chatId };
      // Свой объект на каждое соединение: приложение может отдавать один и тот же, а настройки у соединений свои.
      const user = { id: access.user.id };
      admittedServices.set(user, access.service);
      return { user, chatId };
    },

    accept(client, user, chatId = VOICE_CHAT_FALLBACK) {
      // Два подъёма могли пройти допуск до того, как первый принят: предел держим и здесь.
      if (!hasRoom(user.id)) {
        client.close(RELAY_CLOSE.rateLimited);
        return { receive: () => undefined, closed: () => undefined };
      }
      const service = serviceFor(user);
      if (!service) {
        client.close(RELAY_CLOSE.upstream);
        return { receive: () => undefined, closed: () => undefined };
      }
      openConnections.set(user.id, (openConnections.get(user.id) ?? 0) + 1);
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        const left = (openConnections.get(user.id) ?? 1) - 1;
        if (left > 0) openConnections.set(user.id, left);
        else openConnections.delete(user.id);
      };
      let hello: Hello | null = null;
      // Срок ставим до соединения с сервисом: молчун закрывается кодом «протокол», а не «сервис не ответил».
      const helloTimer = setTimeout(() => end(RELAY_CLOSE.protocol), options.helloTimeoutMs ?? DEFAULT_HELLO_TIMEOUT_MS);
      let meter: ReturnType<typeof createRecognitionMeter> | null = null;
      let ready = false;
      let ended = false;
      let finalizeRequested = false;
      let polishStarted = false;
      let polishing = false;
      /** Сервис закончил, пока шла чистка: закрываем браузера, когда чистка ответит. */
      let closeAfterPolish: number | undefined;
      /** Старому клиенту трёх секунд не хватит: говорим ему, что текст готов и чистится, — чистку он ждёт дольше и слова принимает. */
      let stretchesWait = false;
      let stretchTimer: ReturnType<typeof setTimeout> | undefined;
      let session: RecognitionSession | undefined;
      /** Просили у браузера сырой звук, и ни куска ещё не пришло: он может сказать, что не смог. */
      let awaitingPcm = false;

      /** Закрывает обоих один раз; таймеры и соединение с сервисом не остаются висеть. */
      function end(code: number) {
        if (ended) return;
        ended = true;
        clearTimeout(helloTimer);
        clearTimeout(stretchTimer);
        release();
        meter?.end(session?.charge() ?? null);
        client.close(code);
        session?.close();
      }

      const openSession = () => {
        try {
          session = openRecognition(
            service,
            { context: options.context, connectTimeoutMs: options.upstreamConnectTimeoutMs, maxSessionSeconds, logError, connect: options.connectUpstream },
            {
              onReady(serviceReady) {
                ready = true;
                awaitingPcm = serviceReady.pcmSampleRate !== undefined;
                stretchesWait = !hello?.canWaitText && (serviceReady.finalizeTimeoutMs ?? 0) > OLD_CLIENT_STOP_WAIT_MS;
                if (spending) {
                  meter = createRecognitionMeter({
                    spending,
                    ownerId: user.id,
                    chatId,
                    providerId: service.provider,
                    modelId: serviceReady.modelId,
                    usdPerHour: service.usdPerHour ?? spending.recognitionUsdPerHour,
                    maxSessionSeconds,
                    now,
                    logError,
                  });
                }
                client.send(JSON.stringify(readyMessage(serviceReady)));
              },
              onSoundEnded() {
                awaitingPcm = false;
                meter?.soundEnded();
              },
              onMessage(raw, event) {
                if (ended) return;
                client.send(raw);
                if (event.type !== "text" || !event.finalized || !finalizeRequested) return;
                clearTimeout(stretchTimer);
                // Чистим только после нашей команды «закрепи всё» и только раз: метку <fin> браузер сам вызвать не может.
                if (polishStarted) return;
                polishStarted = true;
                if (polisher) void polish(polisher, event.text.finalText);
                else if (stretchesWait) client.send(JSON.stringify({ polished: { text: null } }));
              },
              onClosed(reason) {
                const code = CLOSE_CODE_BY_REASON[reason];
                // Связь с сервисом чистке не нужна: дожидаемся её, но это время уже не платное.
                if (!polishing || reason === "failed" || reason === "dropped") return end(code);
                meter?.soundEnded();
                closeAfterPolish = code;
              },
            },
          );
          if (ended) session.close();
        } catch (error) {
          // Текст чужой ошибки не пишем: в нём мог бы оказаться адрес или ключ.
          logError(`Голос: не удалось начать соединение с сервисом (${error instanceof Error ? error.name : typeof error})`);
          end(RELAY_CLOSE.upstream);
        }
      };

      openSession();

      /** Захват сырого звука у браузера не запустился: та же диктовка по тому же соединению, но запись придёт обычная. */
      function reopenWithoutPcm(start: Hello) {
        ready = false;
        awaitingPcm = false;
        meter = null;
        const previous = session;
        session = undefined;
        previous?.close();
        openSession();
        beginSession(start, false);
      }

      function beginSession({ audio, languageHints }: Hello, canSendPcm: boolean) {
        session?.begin({ audio, languageHints: acceptedLanguageHints(languageHints, options.allowedLanguageHints) ?? defaultLanguageHints, canSendPcm });
      }

      /** Для Soniox — как всегда; остальным сервисам может быть нужен другой звук и больше времени на ответ. */
      function readyMessage({ pcmSampleRate, finalizeTimeoutMs }: RecognitionReady) {
        return {
          ready: true,
          max_session_seconds: maxSessionSeconds,
          ...((polisher || stretchesWait) && { polish: true }),
          ...(pcmSampleRate !== undefined && { audio_format: "pcm_s16le", sample_rate: pcmSampleRate, num_channels: 1 }),
          ...(finalizeTimeoutMs !== undefined && { finalize_timeout_ms: finalizeTimeoutMs }),
        };
      }

      function stretchWait() {
        client.send(JSON.stringify({ tokens: [{ text: "<fin>", is_final: true }] }));
        stretchTimer = setTimeout(() => {
          logError("Голос: сервис не успел за срок, который ждёт старая версия клиента; обновите @ykurilov/agent-chat-voice на странице");
          end(RELAY_CLOSE.upstream);
        }, OLD_CLIENT_POLISH_WAIT_MS);
      }

      function withinPolishLimit(): boolean {
        if (!polishLimiter || polishLimiter.take(user.id) === null) return true;
        logError("Голос: чистка пропущена, превышен лимит чисток на пользователя");
        return false;
      }

      /** Лимит расходов перед чисткой: исчерпан или проверка не удалась — чистки нет, текст остаётся. */
      async function withinSpendingLimit(): Promise<boolean> {
        if (!spending) return true;
        try {
          await spending.service.assertWithinLimit(user.id, chatId);
          return true;
        } catch (error) {
          if (!(error instanceof SpendingLimitReachedError)) logError(`Голос: чистка пропущена, лимит не проверен: ${error instanceof Error ? error.message : String(error)}`);
          return false;
        }
      }

      /** Чистка закреплённого текста: результат или `null` («оставь как есть») уходит браузеру, если он ещё тут. */
      async function polish(clean: NonNullable<typeof polisher>, text: string) {
        polishing = true;
        const allowed = text.trim() && withinPolishLimit() && (!checksPolishLimit || (await withinSpendingLimit()));
        const polished = allowed ? await clean(text, { ownerId: user.id, chatId }) : null;
        polishing = false;
        if (ended) return;
        client.send(JSON.stringify({ polished: { text: polished } }));
        if (closeAfterPolish !== undefined) end(closeAfterPolish);
      }

      return {
        receive(data) {
          if (ended) return;
          if (byteSize(data) > maxFrameBytes) return end(RELAY_CLOSE.messageTooBig);
          if (!hello) {
            clearTimeout(helloTimer);
            hello = typeof data === "string" ? parseHello(data) : null;
            if (!hello) return end(RELAY_CLOSE.protocol);
            return beginSession(hello, hello.canSendPcm);
          }
          // До «готово» браузер звук не шлёт; приветствие второй раз тоже не принимаем.
          if (!ready) return end(RELAY_CLOSE.protocol);
          if (typeof data !== "string") {
            awaitingPcm = false;
            meter?.audio();
            return session?.sendAudio(data instanceof Uint8Array ? data : new Uint8Array(data));
          }
          if (data === "") return session?.endAudio();
          if (awaitingPcm && isCommand(data, "pcm_unavailable")) return reopenWithoutPcm(hello);
          if (isCommand(data, "finalize")) {
            if (stretchesWait && !finalizeRequested) stretchWait();
            finalizeRequested = true;
            return session?.finalize();
          }
          end(RELAY_CLOSE.protocol);
        },
        closed() {
          if (ended) return;
          ended = true;
          clearTimeout(helloTimer);
          clearTimeout(stretchTimer);
          release();
          meter?.end(session?.charge() ?? null);
          session?.close();
        },
      };
    },
  };
}

const utf8 = new TextEncoder();

function byteSize(data: string | ArrayBuffer | Uint8Array): number {
  return typeof data === "string" ? utf8.encode(data).byteLength : data.byteLength;
}
