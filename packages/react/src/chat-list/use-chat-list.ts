import { useCallback, useEffect, useRef, useState } from "react";
import type { AppRefusal } from "../app-refusal";
import { defaultRememberKey, readRememberedChat, rememberChat } from "./active-chat-memory";
import {
  ChatCreationRefusedError,
  createChatOnServer,
  deleteChatOnServer,
  fetchChatList,
  renameChatOnServer,
} from "./chat-list-client";
import type { ChatListEntry } from "./chat-list-client";

export type ChatListStatus = "loading" | "ready" | "error";

/** Какое действие не удалось; сам список не загрузился — `status: "error"`. */
export type ChatListActionError = "create" | "rename" | "delete";

export interface UseChatListOptions {
  /** Адрес обработчика чата, например `/api/chat`. */
  api: string;
  /** Какой чат открыть первым (например, из адреса страницы). Главнее запомненного; чата нет в списке — откроется «Чат не найден». */
  initialChatId?: string;
  /** Свой `fetch` — для тестов и особых сред. */
  fetch?: typeof globalThis.fetch;
  /** Ключ запомненного чата. По умолчанию `agent-chat:active-chat:${api}`; у панели агента свой, на человека. Смена ключа — список загружается заново, прежний открытый чат не переносится. */
  rememberKey?: string;
  /** Приложение не дало создать чат (`chat_creation_refused`): та же весть, что `onTurnRefused` у чата. Текст отказа список показывает сам. */
  onCreateRefused?: (refusal: AppRefusal) => void;
  /**
   * Пока `true`, загруженный список сам не выбирает и не создаёт открытый чат: его откроет приложение (панель — найденный
   * чат объекта). Стало `false`, а открытого чата так и нет — выбор как обычно: запомненный, первый или новый.
   */
  deferInitialChat?: boolean;
}

export interface ChatListState {
  status: ChatListStatus;
  items: ChatListEntry[];
  /** Открытый чат; `null`, пока список грузится или не загрузился. */
  activeChatId: string | null;
  error: ChatListActionError | null;
  /** Отказ приложения, из-за которого `error` — `create`: его слова показываются вместо общего «Не удалось создать чат». */
  creationRefusal: AppRefusal | null;
  creating: boolean;
  /** Чат, удаление которого ждёт подтверждения: его удаляет `confirmDelete`. */
  deleteRequest: { id: string; title: string | null } | null;
  deleting: boolean;
  /** Открыть чат. `remember: false` — не запоминать его: после перезагрузки откроется прежний запомненный (чат объекта в панели). */
  select(chatId: string, options?: { remember?: boolean }): void;
  /** Открывает пустой чат (без названия и без сообщений), если он уже есть, иначе создаёт новый. `false` — не вышло (`error` — `create`). */
  create(): Promise<boolean>;
  /**
   * Пустое или прежнее название — ничего не делает. Не вышло — прежнее название возвращается, `error` — `rename`.
   * `false` — отказ, иначе `true`; обещание не отклоняется.
   */
  rename(chatId: string, title: string): Promise<boolean>;
  /**
   * Удаляет чат сразу, без `deleteRequest`: когда подтверждение спрашивает сам интерфейс. Не вышло — чат остаётся в
   * списке, `error` — `delete`, а обещание отклоняется. Не слушать обещание можно.
   */
  remove(chatId: string): Promise<void>;
  requestDelete(chatId: string): void;
  cancelDelete(): void;
  /** Удаляет чат из `deleteRequest`; можно звать сразу после `requestDelete`. Отказ — только в `error`: обещание не отклоняется. */
  confirmDelete(): Promise<void>;
  /** Тихо обновляет список (название появилось, порядок сменился); отказ не показывается. */
  refresh(): Promise<void>;
  /** Загружает список заново после отказа. */
  reload(): void;
}

/**
 * Чат без названия и без сообщений; старый чат с одними файлами тоже без названия, но время его активности позже создания.
 * Чат объекта (урок) пустым не считается: «Новый чат» не должен открывать урок, даже если в нём одно приветствие.
 * Обычный чат с одним приветствием (дата приветствия — дата чата) пустой: его и откроет «Новый чат».
 */
const isEmptyChat = (item: ChatListEntry) => item.title === null && item.updatedAt === item.createdAt && item.subjectKey === undefined;

/** Список нового человека, пока он не загружен: ничего от прежнего. */
const NOTHING_LOADED = {
  status: "loading",
  items: [],
  activeChatId: null,
  error: null,
  creationRefusal: null,
  creating: false,
  deleteRequest: null,
  deleting: false,
} satisfies Partial<ChatListState>;

const collapse = (title: string) => title.trim().replace(/\s+/g, " ");

/** Отказ уже показан в `error`: обещание, которое никто не слушает, не должно падать необработанной ошибкой. */
function mayBeIgnored(action: Promise<void>): Promise<void> {
  action.catch(() => undefined);
  return action;
}

/** Состояние списка чатов: загрузка, выбор открытого чата, создание, переименование и удаление. Ничего не рисует. */
export function useChatList({ api, initialChatId, fetch: customFetch, rememberKey, onCreateRefused, deferInitialChat = false }: UseChatListOptions): ChatListState {
  const memoryKey = rememberKey ?? defaultRememberKey(api);
  const [status, setStatus] = useState<ChatListStatus>("loading");
  const [items, setItems] = useState<ChatListEntry[]>([]);
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [error, setError] = useState<ChatListActionError | null>(null);
  const [creationRefusal, setCreationRefusal] = useState<AppRefusal | null>(null);
  const [creating, setCreating] = useState(false);
  const [deleteRequest, setDeleteRequest] = useState<ChatListState["deleteRequest"]>(null);
  const [deleting, setDeleting] = useState(false);

  // Сменился человек: в этом же кадре — ни списка, ни открытого чата, ни действий прежнего.
  const [stateKey, setStateKey] = useState(memoryKey);
  const keyChanged = stateKey !== memoryKey;
  if (keyChanged) {
    setStateKey(memoryKey);
    setStatus("loading");
    setItems([]);
    setActiveChatId(null);
    setError(null);
    setCreationRefusal(null);
    setCreating(false);
    setDeleteRequest(null);
    setDeleting(false);
  }
  /** Ключ, под которым список сейчас на экране: ответ, пришедший после смены человека, к новому не относится. */
  const keyRef = useRef(memoryKey);
  keyRef.current = memoryKey;

  const fetchRef = useRef(customFetch);
  fetchRef.current = customFetch;
  const refusedRef = useRef(onCreateRefused);
  refusedRef.current = onCreateRefused;
  const send: typeof globalThis.fetch = useCallback((input, init) => (fetchRef.current ?? globalThis.fetch)(input, init), []);
  const itemsRef = useRef(items);
  itemsRef.current = keyChanged ? [] : items;
  const activeRef = useRef(activeChatId);
  activeRef.current = keyChanged ? null : activeChatId;
  /** Запрос удаления, известный до перерисовки: `confirmDelete` может прийти в том же обработчике, что и `requestDelete`. */
  const deleteRequestRef = useRef(deleteRequest);
  deleteRequestRef.current = keyChanged ? null : deleteRequest;
  const initialRef = useRef(initialChatId);
  const deferRef = useRef(deferInitialChat);
  deferRef.current = deferInitialChat;
  /** Список загружен, пока выбор открытого чата отложен (`deferInitialChat`): номер той загрузки. */
  const deferredChoice = useRef<number | null>(null);
  /** Номер последней полной загрузки: ответы более ранних игнорируются. */
  const loadRequest = useRef(0);
  /** Номер последнего запроса списка (загрузка или тихое обновление): устаревшее обновление не затирает свежее. */
  const listRequest = useRef(0);
  /** Ключ, под который загружен список: другой ключ — другой человек, его список и его запомненный чат. */
  const loadedKey = useRef<string | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  /** Ответ на запрос, начатый для человека `key`, ещё нужен: компонент жив и человек тот же. */
  const stillFor = useCallback((key: string) => alive.current && keyRef.current === key, []);

  /** Создать чат не вышло: ошибка `create`, со словами приложения, если оно отказало само. */
  const failCreate = useCallback(
    (cause: unknown) => {
      const refusal = cause instanceof ChatCreationRefusedError ? cause.refusal : null;
      setCreationRefusal(refusal);
      setError("create");
      if (refusal) refusedRef.current?.(refusal);
    },
    [],
  );

  const activate = useCallback(
    (chatId: string, remember = true) => {
      activeRef.current = chatId;
      setActiveChatId(chatId);
      if (remember) rememberChat(memoryKey, chatId);
    },
    [memoryKey],
  );

  /** Новый пустой чат на сервере: первым в списке и открытым. `false` — человек сменился, пока чат создавался. */
  const createAndOpen = useCallback(async () => {
    const id = await createChatOnServer(api, send);
    if (!stillFor(memoryKey)) return false;
    const now = new Date().toISOString();
    setItems((current) => [{ id, title: null, createdAt: now, updatedAt: now }, ...current.filter((item) => item.id !== id)]);
    activate(id);
    return true;
  }, [activate, api, memoryKey, send, stillFor]);

  /** Открыть чат после загрузки списка: из адреса, запомненный, первый или новый. */
  const openInitialChat = useCallback(
    async (loaded: ChatListEntry[], request: number) => {
      const remembered = readRememberedChat(memoryKey);
      const chosen =
        initialRef.current ??
        (remembered !== null && loaded.some((item) => item.id === remembered) ? remembered : loaded[0]?.id);
      if (chosen !== undefined) {
        activate(chosen);
        return;
      }
      try {
        await createAndOpen();
      } catch (cause) {
        if (!stillFor(memoryKey) || request !== loadRequest.current) return;
        // Приложение отказало в первом чате: список загружен, отказ показывается в нём, а не «список не загрузился».
        if (cause instanceof ChatCreationRefusedError) failCreate(cause);
        else setStatus("error");
      }
    },
    [activate, createAndOpen, failCreate, memoryKey, stillFor],
  );

  const load = useCallback(async () => {
    if (loadedKey.current !== memoryKey) {
      // Сменился человек: начальный чат из адреса к нему не относится (список и открытый чат сброшены при отрисовке).
      if (loadedKey.current !== null) initialRef.current = undefined;
      loadedKey.current = memoryKey;
    }
    const request = ++loadRequest.current;
    deferredChoice.current = null;
    listRequest.current += 1;
    setStatus("loading");
    try {
      const loaded = await fetchChatList(api, send);
      if (!alive.current || request !== loadRequest.current) return;
      setItems(loaded);
      setStatus("ready");
      if (activeRef.current !== null) return;
      if (deferRef.current) deferredChoice.current = request;
      else await openInitialChat(loaded, request);
    } catch {
      if (!alive.current || request !== loadRequest.current) return;
      setStatus("error");
      // Адрес чата известен: открываем его и без списка, пусть чат сам скажет, что с ним (история не грузится, чата нет).
      if (activeRef.current === null && initialRef.current !== undefined) activate(initialRef.current);
    }
  }, [activate, api, memoryKey, openInitialChat, send]);

  useEffect(() => {
    void load();
  }, [load]);

  // Отложенный выбор отпустили: чат так никто и не открыл — открыть как после обычной загрузки.
  useEffect(() => {
    const request = deferredChoice.current;
    if (deferInitialChat || request === null) return;
    deferredChoice.current = null;
    if (activeRef.current === null && request === loadRequest.current) void openInitialChat(itemsRef.current, request);
  }, [deferInitialChat, openInitialChat]);

  const refresh = useCallback(async () => {
    const request = ++listRequest.current;
    try {
      const loaded = await fetchChatList(api, send);
      if (stillFor(memoryKey) && request === listRequest.current) setItems(loaded);
    } catch {
      // Тихое обновление: устаревший список лучше сообщения об ошибке.
    }
  }, [api, memoryKey, send, stillFor]);

  const create = useCallback(async () => {
    setError(null);
    setCreating(true);
    try {
      // Пустой чат ищем по свежим данным: в открытом могли написать, а список ещё не знает.
      // Пустой — без названия и без сообщений: у чата с сообщениями время последней активности позже создания.
      const fresh = await fetchChatList(api, send).catch(() => null);
      if (!stillFor(memoryKey)) return false;
      if (fresh) setItems(fresh);
      const empty = (fresh ?? itemsRef.current).find(isEmptyChat);
      if (!empty) return await createAndOpen();
      activate(empty.id);
      return true;
    } catch (cause) {
      if (stillFor(memoryKey)) failCreate(cause);
      return false;
    } finally {
      if (stillFor(memoryKey)) setCreating(false);
    }
  }, [activate, api, createAndOpen, failCreate, memoryKey, send, stillFor]);

  const select = useCallback(
    (chatId: string, options?: { remember?: boolean }) => {
      setError(null);
      activate(chatId, options?.remember ?? true);
    },
    [activate],
  );

  const rename = useCallback(
    async (chatId: string, title: string) => {
      const normalized = collapse(title);
      const current = itemsRef.current.find((item) => item.id === chatId);
      if (!current || normalized === "" || normalized === current.title) return true;
      setError(null);
      const setTitle = (value: string | null) =>
        setItems((list) => list.map((item) => (item.id === chatId ? { ...item, title: value } : item)));
      setTitle(normalized);
      try {
        const saved = await renameChatOnServer(api, send, chatId, normalized);
        if (stillFor(memoryKey)) setTitle(saved);
        return true;
      } catch {
        if (stillFor(memoryKey)) {
          setTitle(current.title);
          setError("rename");
        }
        return false;
      }
    },
    [api, memoryKey, send, stillFor],
  );

  const askToDelete = useCallback((request: ChatListState["deleteRequest"]) => {
    deleteRequestRef.current = request;
    setDeleteRequest(request);
  }, []);

  const requestDelete = useCallback(
    (chatId: string) => {
      const item = itemsRef.current.find((entry) => entry.id === chatId);
      if (item) askToDelete({ id: item.id, title: item.title });
    },
    [askToDelete],
  );

  const cancelDelete = useCallback(() => askToDelete(null), [askToDelete]);

  /** Удаляет чат; `onSettled` — ответ сервера получен (в том же кадре, что и новый список или `error`). Отказ отклоняет обещание. */
  const deleteChat = useCallback(
    async (id: string, onSettled: () => void) => {
      setError(null);
      try {
        await deleteChatOnServer(api, send, id);
      } catch (cause) {
        if (stillFor(memoryKey)) {
          setError("delete");
          onSettled();
        }
        throw cause;
      }
      if (!stillFor(memoryKey)) return;
      const before = itemsRef.current;
      const index = before.findIndex((item) => item.id === id);
      const rest = before.filter((item) => item.id !== id);
      // Второе удаление может закончиться до перерисовки: соседа оно ищет уже без этого чата.
      itemsRef.current = rest;
      setItems((current) => current.filter((item) => item.id !== id));
      onSettled();
      if (activeRef.current !== id) return;
      // Открытый чат исчез: соседний по списку, а если чатов не осталось — новый пустой.
      const next = rest[index] ?? rest[index - 1];
      if (next) {
        activate(next.id);
        return;
      }
      activeRef.current = null;
      setActiveChatId(null);
      try {
        await createAndOpen();
      } catch (cause) {
        if (stillFor(memoryKey)) failCreate(cause);
      }
    },
    [activate, api, createAndOpen, failCreate, memoryKey, send, stillFor],
  );

  const remove = useCallback(
    (chatId: string) =>
      mayBeIgnored(
        deleteChat(chatId, () => {
          if (deleteRequestRef.current?.id === chatId) askToDelete(null);
        }),
      ),
    [askToDelete, deleteChat],
  );

  const confirmDelete = useCallback(async () => {
    const request = deleteRequestRef.current;
    if (!request) return;
    setDeleting(true);
    await deleteChat(request.id, () => {
      askToDelete(null);
      setDeleting(false);
    }).catch(() => undefined);
  }, [askToDelete, deleteChat]);

  const reload = useCallback(() => void load(), [load]);

  return {
    ...(keyChanged ? NOTHING_LOADED : { status, items, activeChatId, error, creationRefusal, creating, deleteRequest, deleting }),
    select,
    create,
    rename,
    remove,
    requestDelete,
    cancelDelete,
    confirmDelete,
    refresh,
    reload,
  };
}
