# @ykurilov/agent-chat-skin-rassvet

## 0.130.0

### Minor Changes

- c15b042: Новый скин в дизайн-системе «Рассвет»: чат, список чатов, панель агента и экран памяти. Тема только светлая. Tailwind не нужен.
  
  Подключение: `pnpm add @ykurilov/agent-chat-skin-rassvet`, один импорт `@ykurilov/agent-chat-skin-rassvet/styles.css`, экраны `AgentChat`, `ChatWorkspace` и `AgentPanel` из `@ykurilov/agent-chat-skin-rassvet/chat`. CSS задаёт стили всей страницы, рядом с CSS другого скина его не подключают. Ограничения и части с временным простым видом перечислены в README пакета.
  
  Приложениям на «Одуванчике» и «Тандеме» обновление ничего не требует.

### Patch Changes

- Updated dependencies [ecacbc1]
  - @ykurilov/agent-chat-react@0.130.0
