# Скин Рассвет

`@ykurilov/agent-chat-skin-rassvet` — скин Agent Chat SDK в дизайн-системе «Рассвет», договор `ChatSkin` [v44](../../docs/skin-v44.md). Собран из готовых деталей пакета [`@ykurilov/rassvet`](https://www.npmjs.com/package/@ykurilov/rassvet). **Тема только светлая.** Части, для которых в «Рассвете» пока нет детали, работают, но выглядят просто: [список ниже](#что-пока-выглядит-просто).

## Подключение

```sh
pnpm add @ykurilov/agent-chat-react @ykurilov/agent-chat-skin-rassvet
```

Все пакеты SDK ставьте одной версии. `@ykurilov/rassvet` приходит вместе со скином; если приложение само берёт из него детали, добавьте его и в свои прямые зависимости. Нужны React 19 и Node.js 22.18 или новее (в ветке 24 — с 24.11).

CSS подключается один раз, JavaScript скина его не импортирует:

```css
@import "@ykurilov/agent-chat-skin-rassvet/styles.css";
```

Стили и шрифты «Рассвета» уже внутри: отдельно `@ykurilov/rassvet/styles.css` не нужен. Tailwind и `@source` скину не нужны.

```tsx
import { ChatWorkspace } from "@ykurilov/agent-chat-skin-rassvet/chat";

<div style={{ height: "100dvh" }}>
  <ChatWorkspace api="/api/chat" />
</div>
```

- `/chat` — `AgentChat`, `ChatWorkspace` и `AgentPanel` с этим скином по умолчанию. Явный `skin` имеет приоритет. Провайдер панели и хуки берутся из `@ykurilov/agent-chat-react/panel`.
- Корень пакета — `rassvetSkin` для экранов из `@ykurilov/agent-chat-react` и `rassvetMemorySkin` для `AgentMemory`.

В демо репозитория: `/?skin=rassvet`.

## Чат внутри своей рамки «Рассвета»

У приложения уже есть `AppFrame` из `@ykurilov/rassvet` — ставьте в него `AgentChat`, а чаты отдайте в `lists`. `ChatWorkspace` внутри рамки не нужен: у него своя панель чатов. Переименование и удаление стоят у самой строки, удаление рамка переспрашивает сама:

```tsx
import { useChatList } from "@ykurilov/agent-chat-react";
import { AgentChat } from "@ykurilov/agent-chat-skin-rassvet/chat";
import { AppFrame, Screen } from "@ykurilov/rassvet";

const chats = useChatList({ api: "/api/chat" });
const id = chats.activeChatId;
const nameOf = (chat?: { title: string | null }) => chat?.title ?? "Новый чат";

const rows = chats.items.map((chat) => ({
  id: chat.id,
  name: nameOf(chat),
  open: chat.id === id,
  onPress: () => chats.select(chat.id),
  rename: async (name: string) => {
    if (!(await chats.rename(chat.id, name))) throw new Error("rename");
  },
  remove: () => chats.remove(chat.id),
}));

<AppFrame
  app={app}
  person={person}
  settings={settings}
  action={{ name: "Новый чат", icon: "plus", onPress: () => void chats.create() }}
  lists={[{ title: "Чаты", rows }]}
>
  <Screen name={nameOf(chats.items.find((chat) => chat.id === id))} layout="fill">
    {id && <AgentChat key={id} api="/api/chat" chatId={id} onTurnFinished={() => void chats.refresh()} />}
  </Screen>
</AppFrame>;
```

Рамка узнаёт об отказе по отклонённому обещанию и показывает его у своей строки. `chats.remove` отклоняет его сам, `chats.rename` отвечает `false`, поэтому в примере `false` превращается в ошибку. `fault` у списка передавать не нужно.

## Стили действуют на всю страницу

`styles.css` задаёт основу страницы, а не только вид чата: шрифт, фон и цвет текста у `body`, сброс отступов, списков, заголовков, ссылок и кнопок. Обычные правила приложения его перебивают, правила внутри `@layer` — нет. Поэтому в приложении с Tailwind 4 утилиты внешних отступов вроде `m-4` не сработают. Не подключайте на одной странице CSS другого скина.

## Надписи

Надписи берутся из `ChatLabelsProvider`. Собственные надписи деталей «Рассвета» («Скачать», «Убрать», календарь и другие) — в необязательной группе `parts` словаря. С `englishLabels` они английские. [Подробнее](../../docs/skin-v43.md#надписи-деталей-labelsparts).

## Ограничения

- Тёмной темы нет: `data-theme="dark"` и класс `dark` вид не меняют.
- Голосовой диалог (`dialog`) и виды поля ввода (`composerOptions`) не поддержаны: скин их не показывает. Диктовка в поле ввода работает; пока она идёт и пока текст приводят в порядок, поле закрыто для правки и отправки.
- Нет готового `AppShellChatWorkspace` и отдельного `embedded.css` для страницы без общих стилей.
- Нет экранов песочницы, сценариев, навыков, MCP, мессенджеров и карточки клиента. Для них есть скины Тандема, для песочницы и сценариев — ещё и Одуванчика; их CSS подключайте на отдельной странице.

## Что пока выглядит просто

Всё перечисленное работает, но собрано из простой разметки в цветах «Рассвета». Вид изменится, когда в дизайн-системе появятся готовые детали:

- список чатов, панель агента и её кнопка, экран памяти, «Чат не найден»;
- время служебных сообщений (`at`) не показано: в детали `AgentNotice` нет для него места;
- фоновая задача, сообщение сотрудника и закрытый чат; подтверждение у помощника после решения — отметка словами в его строке;
- ход рассуждений, поручение помощнику и вызов инструмента без подтверждения;
- виджеты «несколько вариантов», «оценка», «форма» и свои виджеты; вопрос с одним выбором уже на готовой детали;
- схемы и их просмотр, живые демонстрации, видео, сбой и остановка рисования картинок;
- свои кнопки приложения под ответом и у поля ввода;
- строка запасной модели, время рядом с «Думает», раскрытие сводки сжатой истории.
