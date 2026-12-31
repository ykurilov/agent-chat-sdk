# @ykurilov/agent-chat-skin-rassvet

## 0.133.0

### Minor Changes

- 64b5b8f: Повтор одной картинки в ответе: «Повторить» на месте несозданной или остановленной картинки рисует заново только её. Соседние картинки и текст не меняются. Включается на сервере: `imageRetry: images.retry` в `createChatHandler`. Без этой строки всё как раньше. Договор скина 45, всё новое необязательно. Рассвету нужен `@ykurilov/rassvet` от 0.1.6.
  
  В ошибках `generate_images` появилась пометка `повтор: false`: отказ по содержанию и картинка сверх предела за ход. Отказы Runware `invalidProviderContent` и `sensitiveContentDetected` теперь имеют вид `content`.
  
  `beforeTurn` и `turnNotStarted` получают поле `imageRetry`, когда повторяют одну картинку. Повтор начался — `turnNotStarted` не зовётся: квота потрачена.

### Patch Changes

- Updated dependencies [64b5b8f]
- Updated dependencies [490913b]
- Updated dependencies [b6f7914]
- Updated dependencies [9f99e2c]
  - @ykurilov/agent-chat-react@0.133.0

## 0.132.1

### Patch Changes

- fc3ea14: Скин «Рассвет» на `@ykurilov/rassvet` 0.1.5: у уведомлений о фоновых задачах видно время события, сбой и остановку рисования картинок показывает сама деталь картинок.
- Updated dependencies [1018da9]
  - @ykurilov/agent-chat-react@0.132.1

## 0.132.0

### Minor Changes

- a01b8ee: Просьба разрешения показывает поля действия понятными названиями: `metadata: { fieldLabels: { folder: "Папка" } }` инструмента или `title` свойства схемы. Фоновая задача, которая ждёт разрешения, показывает само действие и его данные. У служебных сообщений есть время события `at`; Тандем и Одуванчик показывают его в плашке, Рассвет пока нет. Договор скина 44, всё новое необязательно.

### Patch Changes

- Updated dependencies [a01b8ee]
  - @ykurilov/agent-chat-react@0.132.0

## 0.131.1

### Patch Changes

- 1089f09: Просьба инструмента с готовым названием стоит этим названием, без «Агент хочет:». Строка «Думал» и другие раскрывающиеся строки ответа стоят на левой линии текста, перед карточкой просьбы есть отступ. Пока просьба ждёт решения и текста в ответе нет, действий под ней нет.
- @ykurilov/agent-chat-react@0.131.1

## 0.131.0

### Minor Changes

- d8d74e4: Скин «Рассвет» перешёл на готовые детали `@ykurilov/rassvet` 0.1.3: подтверждение действия (в чате, у помощника и у фоновой задачи), служебные сообщения о задачах, строка лимита, отмена отправки во время загрузки файла, состояния диктовки, подписи картинок и картинки во всю ширину. Пока идёт диктовка или текст приводят в порядок, поле закрыто для правки и отправки. В README — пример списка чатов в своей рамке `AppFrame`.
  
  При обновлении ничего менять не нужно; своя прямая зависимость от `@ykurilov/rassvet` — `^0.1.3`.

### Patch Changes

- Updated dependencies [d93a352]
- Updated dependencies [029825d]
  - @ykurilov/agent-chat-react@0.131.0

## 0.130.0

### Minor Changes

- c15b042: Новый скин в дизайн-системе «Рассвет»: чат, список чатов, панель агента и экран памяти. Тема только светлая. Tailwind не нужен.
  
  Подключение: `pnpm add @ykurilov/agent-chat-skin-rassvet`, один импорт `@ykurilov/agent-chat-skin-rassvet/styles.css`, экраны `AgentChat`, `ChatWorkspace` и `AgentPanel` из `@ykurilov/agent-chat-skin-rassvet/chat`. CSS задаёт стили всей страницы, рядом с CSS другого скина его не подключают. Ограничения и части с временным простым видом перечислены в README пакета.
  
  Приложениям на «Одуванчике» и «Тандеме» обновление ничего не требует.

### Patch Changes

- Updated dependencies [ecacbc1]
  - @ykurilov/agent-chat-react@0.130.0
