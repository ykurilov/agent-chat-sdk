# @ykurilov/agent-chat-skin-rassvet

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
