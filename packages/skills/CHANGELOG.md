# @ykurilov/agent-chat-skills

## 0.133.0

### Patch Changes

- Updated dependencies [64b5b8f]
- Updated dependencies [490913b]
- Updated dependencies [2c5e7b2]
  - @ykurilov/agent-chat-core@0.133.0

## 0.132.1

### Patch Changes

- @ykurilov/agent-chat-core@0.132.1

## 0.132.0

### Patch Changes

- Updated dependencies [a01b8ee]
  - @ykurilov/agent-chat-core@0.132.0

## 0.131.1

### Patch Changes

- @ykurilov/agent-chat-core@0.131.1

## 0.131.0

### Patch Changes

- @ykurilov/agent-chat-core@0.131.0

## 0.130.0

### Patch Changes

- @ykurilov/agent-chat-core@0.130.0

## 0.129.0

### Patch Changes

- @ykurilov/agent-chat-core@0.129.0

## 0.128.0

### Patch Changes

- @ykurilov/agent-chat-core@0.128.0

## 0.127.1

### Patch Changes

- @ykurilov/agent-chat-core@0.127.1

## 0.127.0

### Patch Changes

- @ykurilov/agent-chat-core@0.127.0

## 0.126.0

### Patch Changes

- @ykurilov/agent-chat-core@0.126.0

## 0.125.0

### Patch Changes

- Updated dependencies [8880fcb]
  - @ykurilov/agent-chat-core@0.125.0

## 0.124.2

### Patch Changes

- @ykurilov/agent-chat-core@0.124.2

## 0.124.1

### Patch Changes

- @ykurilov/agent-chat-core@0.124.1

## 0.124.0

### Patch Changes

- @ykurilov/agent-chat-core@0.124.0

## 0.123.0

### Patch Changes

- @ykurilov/agent-chat-core@0.123.0

## 0.122.1

### Patch Changes

- @ykurilov/agent-chat-core@0.122.1

## 0.122.0

### Patch Changes

- Updated dependencies [5764e7c]
  - @ykurilov/agent-chat-core@0.122.0

## 0.121.0

### Patch Changes

- Updated dependencies [e570608]
  - @ykurilov/agent-chat-core@0.121.0

## 0.120.0

### Patch Changes

- Updated dependencies [18333fe]
  - @ykurilov/agent-chat-core@0.120.0

## 0.119.1

### Patch Changes

- Updated dependencies [6f410d9]
  - @ykurilov/agent-chat-core@0.119.1

## 0.119.0

### Patch Changes

- Updated dependencies [77bd361]
  - @ykurilov/agent-chat-core@0.119.0

## 0.118.1

### Patch Changes

- Updated dependencies [1d176e3]
  - @ykurilov/agent-chat-core@0.118.1

## 0.118.0

### Patch Changes

- Updated dependencies [515ad0c]
  - @ykurilov/agent-chat-core@0.118.0

## 0.117.0

### Patch Changes

- @ykurilov/agent-chat-core@0.117.0

## 0.116.0

### Patch Changes

- @ykurilov/agent-chat-core@0.116.0

## 0.115.1

### Patch Changes

- @ykurilov/agent-chat-core@0.115.1

## 0.115.0

### Patch Changes

- @ykurilov/agent-chat-core@0.115.0

## 0.114.0

### Patch Changes

- @ykurilov/agent-chat-core@0.114.0

## 0.113.0

### Patch Changes

- @ykurilov/agent-chat-core@0.113.0

## 0.112.1

### Patch Changes

- @ykurilov/agent-chat-core@0.112.1

## 0.112.0

### Patch Changes

- Updated dependencies [ca34740]
  - @ykurilov/agent-chat-core@0.112.0

## 0.111.0

### Patch Changes

- Updated dependencies [569661f]
  - @ykurilov/agent-chat-core@0.111.0

## 0.110.1

### Patch Changes

- @ykurilov/agent-chat-core@0.110.1

## 0.110.0

### Patch Changes

- Updated dependencies [d725597]
  - @ykurilov/agent-chat-core@0.110.0

## 0.109.0

### Patch Changes

- Updated dependencies [a9a6e72]
  - @ykurilov/agent-chat-core@0.109.0

## 0.108.0

### Patch Changes

- Updated dependencies [b951be1]
  - @ykurilov/agent-chat-core@0.108.0

## 0.107.2

### Patch Changes

- 4430082: Хранилища SQLite и PostgreSQL собираются бандлером Next.js (Turbopack и webpack, `next dev`, `next build`, `output: "standalone"`) без `serverExternalPackages` и без настройки трассировки. Раньше сборка падала с «Module not found: Can't resolve '../drizzle'» (путь к папке миграций бандлер принимал за импорт), а standalone-сервер — с «Can't find meta/_journal.json» (папку миграций Next не копировал). Теперь миграции вшиты в код пакетов (`applyEmbeddedMigrations` и тип `EmbeddedMigration` в ядре), журнал и хеши миграций прежние: существующие базы ничего не применяют заново.
- Updated dependencies [4430082]
  - @ykurilov/agent-chat-core@0.107.2

## 0.107.1

### Patch Changes

- @ykurilov/agent-chat-core@0.107.1

## 0.107.0

### Patch Changes

- @ykurilov/agent-chat-core@0.107.0

## 0.106.0

### Patch Changes

- 97accee: SQLite: две копии сервера на одном файле больше не падают при запуске на новой миграции. Журнал миграций читается под замком записи, в одной транзакции с миграциями.
- Updated dependencies [4d9f052]
- Updated dependencies [8a2dd8b]
- Updated dependencies [6868584]
- Updated dependencies [78c4f81]
- Updated dependencies [dd25986]
- Updated dependencies [2bdba0e]
- Updated dependencies [4d9f052]
- Updated dependencies [7a51a46]
- Updated dependencies [87b7077]
- Updated dependencies [44c83ff]
  - @ykurilov/agent-chat-core@0.106.0

## 0.105.1

### Patch Changes

- @ykurilov/agent-chat-core@0.105.1

## 0.105.0

### Patch Changes

- @ykurilov/agent-chat-core@0.105.0

## 0.104.0

### Patch Changes

- @ykurilov/agent-chat-core@0.104.0

## 0.103.0

### Patch Changes

- @ykurilov/agent-chat-core@0.103.0

## 0.102.2

### Patch Changes

- @ykurilov/agent-chat-core@0.102.2

## 0.102.1

### Patch Changes

- @ykurilov/agent-chat-core@0.102.1

## 0.102.0

### Patch Changes

- @ykurilov/agent-chat-core@0.102.0

## 0.101.3

### Patch Changes

- @ykurilov/agent-chat-core@0.101.3

## 0.101.2

### Patch Changes

- @ykurilov/agent-chat-core@0.101.2

## 0.101.1

### Patch Changes

- Updated dependencies [0c258ee]
  - @ykurilov/agent-chat-core@0.101.1

## 0.101.0

### Patch Changes

- Updated dependencies [7400938]
  - @ykurilov/agent-chat-core@0.101.0

## 0.100.1

### Patch Changes

- @ykurilov/agent-chat-core@0.100.1

## 0.100.0

### Patch Changes

- Updated dependencies [2f96ad1]
- Updated dependencies [79b85b8]
  - @ykurilov/agent-chat-core@0.100.0

## 0.99.0

### Patch Changes

- Updated dependencies [5e688b2]
  - @ykurilov/agent-chat-core@0.99.0

## 0.98.1

### Patch Changes

- @ykurilov/agent-chat-core@0.98.1

## 0.98.0

### Patch Changes

- @ykurilov/agent-chat-core@0.98.0

## 0.97.2

### Patch Changes

- @ykurilov/agent-chat-core@0.97.2

## 0.97.1

### Patch Changes

- Updated dependencies [bdb32b8]
  - @ykurilov/agent-chat-core@0.97.1

## 0.97.0

### Patch Changes

- Updated dependencies [ed2b0d0]
  - @ykurilov/agent-chat-core@0.97.0

## 0.96.1

### Patch Changes

- @ykurilov/agent-chat-core@0.96.1

## 0.96.0

### Patch Changes

- Updated dependencies [c6be487]
  - @ykurilov/agent-chat-core@0.96.0

## 0.95.3

### Patch Changes

- @ykurilov/agent-chat-core@0.95.3

## 0.95.2

### Patch Changes

- @ykurilov/agent-chat-core@0.95.2

## 0.95.1

### Patch Changes

- Updated dependencies [294e408]
  - @ykurilov/agent-chat-core@0.95.1

## 0.95.0

### Patch Changes

- @ykurilov/agent-chat-core@0.95.0

## 0.94.0

### Patch Changes

- @ykurilov/agent-chat-core@0.94.0

## 0.93.0

### Patch Changes

- Updated dependencies [4f97a07]
  - @ykurilov/agent-chat-core@0.93.0

## 0.92.0

### Patch Changes

- Updated dependencies [6b9b6ba]
  - @ykurilov/agent-chat-core@0.92.0

## 0.91.0

### Patch Changes

- @ykurilov/agent-chat-core@0.91.0

## 0.90.0

### Patch Changes

- Updated dependencies [302ab32]
  - @ykurilov/agent-chat-core@0.90.0

## 0.89.1

### Patch Changes

- @ykurilov/agent-chat-core@0.89.1

## 0.89.0

### Patch Changes

- @ykurilov/agent-chat-core@0.89.0

## 0.88.0

### Patch Changes

- @ykurilov/agent-chat-core@0.88.0

## 0.87.14

### Patch Changes

- @ykurilov/agent-chat-core@0.87.14

## 0.87.13

### Patch Changes

- @ykurilov/agent-chat-core@0.87.13

## 0.87.12

### Patch Changes

- @ykurilov/agent-chat-core@0.87.12

## 0.87.11

### Patch Changes

- @ykurilov/agent-chat-core@0.87.11

## 0.87.10

### Patch Changes

- @ykurilov/agent-chat-core@0.87.10

## 0.87.9

### Patch Changes

- Updated dependencies [16dfbcd]
  - @ykurilov/agent-chat-core@0.87.9

## 0.87.8

### Patch Changes

- Updated dependencies [5fed519]
  - @ykurilov/agent-chat-core@0.87.8

## 0.87.7

### Patch Changes

- @ykurilov/agent-chat-core@0.87.7

## 0.87.6

### Patch Changes

- @ykurilov/agent-chat-core@0.87.6

## 0.87.5

### Patch Changes

- @ykurilov/agent-chat-core@0.87.5

## 0.87.4

### Patch Changes

- @ykurilov/agent-chat-core@0.87.4

## 0.87.3

### Patch Changes

- Updated dependencies [eb19945]
  - @ykurilov/agent-chat-core@0.87.3

## 0.87.2

### Patch Changes

- Updated dependencies [9c34bd4]
  - @ykurilov/agent-chat-core@0.87.2

## 0.87.1

### Patch Changes

- Updated dependencies [820bc3b]
  - @ykurilov/agent-chat-core@0.87.1

## 0.87.0

### Patch Changes

- Updated dependencies [eec4550]
  - @ykurilov/agent-chat-core@0.87.0

## 0.86.1

### Patch Changes

- Updated dependencies [f23e7bc]
  - @ykurilov/agent-chat-core@0.86.1

## 0.86.0

### Patch Changes

- Updated dependencies [ae9467a]
  - @ykurilov/agent-chat-core@0.86.0

## 0.85.0

### Patch Changes

- Updated dependencies [1f7a921]
  - @ykurilov/agent-chat-core@0.85.0

## 0.84.0

### Patch Changes

- Updated dependencies [5e90be0]
  - @ykurilov/agent-chat-core@0.84.0

## 0.83.3

### Patch Changes

- @ykurilov/agent-chat-core@0.83.3

## 0.83.2

### Patch Changes

- Updated dependencies [f63dea9]
  - @ykurilov/agent-chat-core@0.83.2

## 0.83.1

### Patch Changes

- @ykurilov/agent-chat-core@0.83.1

## 0.83.0

### Patch Changes

- Updated dependencies [bad76a9]
  - @ykurilov/agent-chat-core@0.83.0

## 0.82.1

### Patch Changes

- @ykurilov/agent-chat-core@0.82.1

## 0.82.0

### Patch Changes

- @ykurilov/agent-chat-core@0.82.0

## 0.81.0

### Patch Changes

- Updated dependencies [58204d2]
  - @ykurilov/agent-chat-core@0.81.0

## 0.80.1

### Patch Changes

- Updated dependencies [d59ae4e]
  - @ykurilov/agent-chat-core@0.80.1

## 0.80.0

### Patch Changes

- Updated dependencies [2cc8429]
  - @ykurilov/agent-chat-core@0.80.0

## 0.79.1

### Patch Changes

- @ykurilov/agent-chat-core@0.79.1

## 0.79.0

### Patch Changes

- Updated dependencies [88886de]
  - @ykurilov/agent-chat-core@0.79.0

## 0.78.0

### Patch Changes

- @ykurilov/agent-chat-core@0.78.0

## 0.77.0

### Patch Changes

- Updated dependencies [f4c13da]
  - @ykurilov/agent-chat-core@0.77.0

## 0.76.0

### Patch Changes

- @ykurilov/agent-chat-core@0.76.0

## 0.75.0

### Patch Changes

- @ykurilov/agent-chat-core@0.75.0

## 0.74.0

### Patch Changes

- @ykurilov/agent-chat-core@0.74.0

## 0.73.0

### Patch Changes

- Updated dependencies [34fec8f]
  - @ykurilov/agent-chat-core@0.73.0

## 0.72.0

### Patch Changes

- @ykurilov/agent-chat-core@0.72.0

## 0.71.1

### Patch Changes

- @ykurilov/agent-chat-core@0.71.1

## 0.71.0

### Patch Changes

- Updated dependencies [8b8c651]
  - @ykurilov/agent-chat-core@0.71.0

## 0.70.1

### Patch Changes

- Updated dependencies [ba86a4a]
  - @ykurilov/agent-chat-core@0.70.1

## 0.70.0

### Patch Changes

- Updated dependencies [7e54665]
  - @ykurilov/agent-chat-core@0.70.0

## 0.69.1

### Patch Changes

- Updated dependencies [857777b]
  - @ykurilov/agent-chat-core@0.69.1

## 0.69.0

### Minor Changes

- e6c03dc: Значки шагов и заголовки раздумий (106): в простом виде — ряд значков у «Сделано N шагов» и список «значок + фраза» (`StepIcon`, `icon` в `stepPhrases`, `guessStepIcon`); `thoughtTitles` у службы чата — заголовок раздумья от провайдера или пересказ дешёвой моделью в фоне, хранится в части раздумья, в запрос основной модели не идёт, расход `thought_title`; договор скина 28 (`WorkStepsView.live.icon`, `done.items`, `icons`, `moreIcons`, `Reasoning.title`); фраза навыка с именем.

### Patch Changes

- Updated dependencies [e6c03dc]
  - @ykurilov/agent-chat-core@0.69.0

## 0.68.0

### Patch Changes

- @ykurilov/agent-chat-core@0.68.0

## 0.67.0

### Patch Changes

- @ykurilov/agent-chat-core@0.67.0

## 0.66.0

### Patch Changes

- Updated dependencies [1d57795]
  - @ykurilov/agent-chat-core@0.66.0

## 0.65.1

### Patch Changes

- Updated dependencies [ca56c29]
  - @ykurilov/agent-chat-core@0.65.1

## 0.65.0

### Patch Changes

- Updated dependencies [814ee7f]
  - @ykurilov/agent-chat-core@0.65.0

## 0.64.0

### Patch Changes

- Updated dependencies [99cded9]
  - @ykurilov/agent-chat-core@0.64.0

## 0.63.2

### Patch Changes

- Updated dependencies [c772243]
  - @ykurilov/agent-chat-core@0.63.2

## 0.63.1

### Patch Changes

- @ykurilov/agent-chat-core@0.63.1

## 0.63.0

### Patch Changes

- @ykurilov/agent-chat-core@0.63.0

## 0.62.0

### Patch Changes

- @ykurilov/agent-chat-core@0.62.0

## 0.61.0

### Patch Changes

- Updated dependencies [b3f42a3]
  - @ykurilov/agent-chat-core@0.61.0

## 0.60.0

### Patch Changes

- Updated dependencies [6e8723c]
  - @ykurilov/agent-chat-core@0.60.0

## 0.59.0

### Minor Changes

- fc1f387: Поддельные служебные блоки в ответе модели вырезаются сами. Один список форматов: ядро (`CORE_SERVICE_BLOCKS` — сводка, шаги ответа, место на экране, служебные пометки), пакеты (память `<agent_memory>`, вложения `<attachment>`, навыки `<skill>` и их список, строки сценария) и приложение — `agent.serviceBlocks` (`{ tag }` или `{ name, line, match?, until? }`, ошибка — `TypeError` при создании службы). Блок с начала строки вырезается в потоке до экрана, записи и следующего шага; в прошлых ответах — только в запросе, байт в байт одинаково (кэш). Код, цитаты и упоминания посреди фразы не трогаются, пустым ответ не остаётся. Журнал: `[служебный блок вырезан] тег=… чат=… ответ=… модель=… провайдер=…`.
  
  ### Как обновить приложение
  
  Ничего делать не нужно. Своя вырезка служебных блоков в приложении больше не нужна — свои теги передайте в `agent.serviceBlocks`.

### Patch Changes

- Updated dependencies [fc1f387]
  - @ykurilov/agent-chat-core@0.59.0

## 0.58.0

### Patch Changes

- 760962e: Хранилища пакетов на PostgreSQL можно открывать одновременно на совсем пустой базе. Раньше пакеты разом создавали
  схему `agent_chat`, проигравший падал на `CREATE SCHEMA IF NOT EXISTS`, и его хранилище не работало до перезапуска.
  Теперь схема создаётся под общей блокировкой всех пакетов, она держится только на создании схемы. Миграции идут под
  своей блокировкой пакета: разные пакеты друг друга не ждут, взаимной блокировки нет. Столкновение «такое уже есть»
  повторяется само. Новое в core: `migratePostgresSchema({ connect, lockKey, migrate })` — для своих пакетов на той же
  схеме.
  
  ### Как обновить приложение
  
  Ничего делать не нужно.
- Updated dependencies [332d90e]
- Updated dependencies [2ed600d]
- Updated dependencies [760962e]
  - @ykurilov/agent-chat-core@0.58.0

## 0.57.0

### Patch Changes

- Updated dependencies [ade99cc]
- Updated dependencies [86afa20]
- Updated dependencies [624c10c]
  - @ykurilov/agent-chat-core@0.57.0

## 0.56.0

### Minor Changes

- 949d3b2: Навыки агента: новый пакет `@ykurilov/agent-chat-skills` (список включённых навыков в блоке контекста, загрузка указаний
  инструментом `use_skill`, версии, учёт загрузок, API и экран для админа) и скин экрана `@ykurilov/agent-chat-skin-tandem/skills`.

### Patch Changes

- Updated dependencies [24c313e]
  - @ykurilov/agent-chat-core@0.56.0
