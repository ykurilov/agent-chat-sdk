# @ykurilov/agent-chat-skin-oduvanchik

## Следующий выпуск

- Кнопки `secondary` в слоте `actions` поля ввода и в разделе касаний сценария видны на фоне `--yk-surface-2`: свой фон и тонкая рамка, при наведении темнее. Раньше они сливались с полем.
- Фишки поля ввода (модель, рассуждения, инструменты) с текстом теперь видимые кнопки на всех ширинах: фон и тонкая рамка, при наведении и открытии темнее. Раньше на компьютере они были прозрачными и выглядели как надписи. Фишка рассуждений только со значком (`reasoningChip: "icon"`) остаётся прозрачной. Поведение и CSS-имена прежние.
- Phosphor во всех встроенных значках Markdown, уведомлений, меню и диалогов. Внутренние адаптеры сохраняют ReactMarkdown/remark-gfm и Radix, безопасные ссылки, копирование и управление фокусом. Тандем не изменён.
- Обновление приложения: обновить пакеты SDK одной версией после выпуска, пересобрать и убрать временные подмены значков. API и CSS-импорты прежние, миграций нет.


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
  - @ykurilov/agent-chat-flows@0.133.0
  - @ykurilov/agent-chat-sandbox@0.133.0

## 0.132.1

### Patch Changes

- Updated dependencies [1018da9]
  - @ykurilov/agent-chat-react@0.132.1
  - @ykurilov/agent-chat-flows@0.132.1
  - @ykurilov/agent-chat-sandbox@0.132.1

## 0.132.0

### Minor Changes

- a01b8ee: Просьба разрешения показывает поля действия понятными названиями: `metadata: { fieldLabels: { folder: "Папка" } }` инструмента или `title` свойства схемы. Фоновая задача, которая ждёт разрешения, показывает само действие и его данные. У служебных сообщений есть время события `at`; Тандем и Одуванчик показывают его в плашке, Рассвет пока нет. Договор скина 44, всё новое необязательно.

### Patch Changes

- Updated dependencies [a01b8ee]
  - @ykurilov/agent-chat-react@0.132.0
  - @ykurilov/agent-chat-flows@0.132.0
  - @ykurilov/agent-chat-sandbox@0.132.0

## 0.131.1

### Patch Changes

- @ykurilov/agent-chat-flows@0.131.1
  - @ykurilov/agent-chat-react@0.131.1
  - @ykurilov/agent-chat-sandbox@0.131.1

## 0.131.0

### Patch Changes

- Updated dependencies [d93a352]
- Updated dependencies [029825d]
  - @ykurilov/agent-chat-react@0.131.0
  - @ykurilov/agent-chat-flows@0.131.0
  - @ykurilov/agent-chat-sandbox@0.131.0

## 0.130.0

### Patch Changes

- Updated dependencies [ecacbc1]
  - @ykurilov/agent-chat-react@0.130.0
  - @ykurilov/agent-chat-flows@0.130.0
  - @ykurilov/agent-chat-sandbox@0.130.0

## 0.129.0

### Patch Changes

- @ykurilov/agent-chat-flows@0.129.0
  - @ykurilov/agent-chat-react@0.129.0
  - @ykurilov/agent-chat-sandbox@0.129.0

## 0.128.0

### Patch Changes

- Updated dependencies [46f0dc4]
  - @ykurilov/agent-chat-flows@0.128.0
  - @ykurilov/agent-chat-react@0.128.0
  - @ykurilov/agent-chat-sandbox@0.128.0

## 0.127.1

### Patch Changes

- fb91733: Панель агента ставит фокус в поле ввода и тогда, когда чат появляется позже открытия панели (список чатов ещё грузился). Раньше в этом случае фокус не приходил вовсе.
- @ykurilov/agent-chat-flows@0.127.1
  - @ykurilov/agent-chat-react@0.127.1
  - @ykurilov/agent-chat-sandbox@0.127.1

## 0.127.0

### Patch Changes

- Updated dependencies [f01d521]
  - @ykurilov/agent-chat-flows@0.127.0
  - @ykurilov/agent-chat-react@0.127.0
  - @ykurilov/agent-chat-sandbox@0.127.0

## 0.126.0

### Patch Changes

- Updated dependencies [9ab690e]
  - @ykurilov/agent-chat-flows@0.126.0
  - @ykurilov/agent-chat-react@0.126.0
  - @ykurilov/agent-chat-sandbox@0.126.0

## 0.125.0

### Patch Changes

- Updated dependencies [8880fcb]
  - @ykurilov/agent-chat-react@0.125.0
  - @ykurilov/agent-chat-flows@0.125.0
  - @ykurilov/agent-chat-sandbox@0.125.0

## 0.124.2

### Patch Changes

- Updated dependencies [5934035]
  - @ykurilov/agent-chat-react@0.124.2
  - @ykurilov/agent-chat-flows@0.124.2
  - @ykurilov/agent-chat-sandbox@0.124.2

## 0.124.1

### Patch Changes

- 84b54f3: Перенос длинных вариантов в виджетах, полное название уровня рассуждений под ответом.
- @ykurilov/agent-chat-flows@0.124.1
  - @ykurilov/agent-chat-react@0.124.1
  - @ykurilov/agent-chat-sandbox@0.124.1

## 0.124.0

### Patch Changes

- Updated dependencies [dc6e71e]
  - @ykurilov/agent-chat-react@0.124.0
  - @ykurilov/agent-chat-flows@0.124.0
  - @ykurilov/agent-chat-sandbox@0.124.0

## 0.123.0

### Minor Changes

- 48034be: Живая строка ожидания молчащего шага ответа (договор скина 42).

### Patch Changes

- Updated dependencies [48034be]
  - @ykurilov/agent-chat-react@0.123.0
  - @ykurilov/agent-chat-flows@0.123.0
  - @ykurilov/agent-chat-sandbox@0.123.0

## 0.122.1

### Patch Changes

- Updated dependencies [bd65e00]
  - @ykurilov/agent-chat-react@0.122.1
  - @ykurilov/agent-chat-flows@0.122.1
  - @ykurilov/agent-chat-sandbox@0.122.1

## 0.122.0

### Minor Changes

- 5764e7c: Запасная другая модель хода (modelFallback).

### Patch Changes

- Updated dependencies [5764e7c]
  - @ykurilov/agent-chat-react@0.122.0
  - @ykurilov/agent-chat-flows@0.122.0
  - @ykurilov/agent-chat-sandbox@0.122.0

## 0.121.0

### Patch Changes

- Updated dependencies [e570608]
  - @ykurilov/agent-chat-react@0.121.0
  - @ykurilov/agent-chat-flows@0.121.0
  - @ykurilov/agent-chat-sandbox@0.121.0

## 0.120.0

### Patch Changes

- Updated dependencies [18333fe]
  - @ykurilov/agent-chat-flows@0.120.0
  - @ykurilov/agent-chat-sandbox@0.120.0
  - @ykurilov/agent-chat-react@0.120.0

## 0.119.1

### Patch Changes

- Updated dependencies [6f410d9]
  - @ykurilov/agent-chat-flows@0.119.1
  - @ykurilov/agent-chat-sandbox@0.119.1
  - @ykurilov/agent-chat-react@0.119.1

## 0.119.0

### Minor Changes

- 77bd361: Картинки прошлых ходов облегчены, пределы веса картинок в запросе (pastImageSide, pastImagesBytes, currentImagesBytes), размер запроса в журнале. Ход по сроку помечен и показан отдельно от «Стопа» (договор скина 40); повторное молчание модели — ошибка no_reply без траты всего срока хода.

### Patch Changes

- Updated dependencies [77bd361]
  - @ykurilov/agent-chat-react@0.119.0
  - @ykurilov/agent-chat-sandbox@0.119.0
  - @ykurilov/agent-chat-flows@0.119.0

## 0.118.1

### Patch Changes

- 1d176e3: Предел размера картинки — после ужатия в браузере; устойчивая раскладка поля ввода у порога; peekHistory во время «Переделать» показывает перенесённые ответы.
- @ykurilov/agent-chat-sandbox@0.118.1
  - @ykurilov/agent-chat-flows@0.118.1
  - @ykurilov/agent-chat-react@0.118.1

## 0.118.0

### Minor Changes

- 515ad0c: Вложения: ужатие картинок в браузере, срок зависшей загрузки и «Повторить» (договор скина 39), 413 → too_large, загрузки по порядку выбора. «Переделать» сохраняет ответы человека на виджеты и решения по подтверждениям.

### Patch Changes

- Updated dependencies [515ad0c]
  - @ykurilov/agent-chat-react@0.118.0
  - @ykurilov/agent-chat-sandbox@0.118.0
  - @ykurilov/agent-chat-flows@0.118.0

## 0.117.0

### Minor Changes

- 686d56d: Панель агента: openSubject, activeChatId, своя кнопка вызова (useAgentPanelLauncher, launcher={false}), видимая подпись закрытия на телефоне; название чата не из списка в шапке.

### Patch Changes

- Updated dependencies [686d56d]
  - @ykurilov/agent-chat-react@0.117.0
  - @ykurilov/agent-chat-flows@0.117.0
  - @ykurilov/agent-chat-sandbox@0.117.0

## 0.116.0

### Minor Changes

- 85c1ae5: Сценарии: nudges.stopAfter (касания прекращаются, разговор открыт), pauseNotice (факт о паузе в ходе человека), afterEndRules (своё правило после конца).

### Patch Changes

- Updated dependencies [85c1ae5]
  - @ykurilov/agent-chat-flows@0.116.0
  - @ykurilov/agent-chat-react@0.116.0
  - @ykurilov/agent-chat-sandbox@0.116.0

## 0.115.1

### Patch Changes

- 524b04b: Зона касания 44 px у кнопок поля ввода и под ответом на телефоне; соседние кнопки не перекрываются.
- @ykurilov/agent-chat-flows@0.115.1
  - @ykurilov/agent-chat-react@0.115.1
  - @ykurilov/agent-chat-sandbox@0.115.1

## 0.115.0

### Minor Changes

- 116b51c: Компактный чат на телефоне: поле в одну строку, цепочка ответов после служебного сообщения, одинаковые шаги «×N» (договор скина 37).

### Patch Changes

- Updated dependencies [116b51c]
  - @ykurilov/agent-chat-react@0.115.0
  - @ykurilov/agent-chat-flows@0.115.0
  - @ykurilov/agent-chat-sandbox@0.115.0

## 0.114.0

### Minor Changes

- b7be763: Прогресс загрузки вложений (договор скина 36); стрелка кнопки отправки «Одуванчика» своим значком.

### Patch Changes

- Updated dependencies [b7be763]
  - @ykurilov/agent-chat-react@0.114.0
  - @ykurilov/agent-chat-sandbox@0.114.0
  - @ykurilov/agent-chat-flows@0.114.0

## 0.113.0

### Minor Changes

- e7f0e22: «Отправить» во время загрузки файла запоминается и уходит само после загрузки; договор скина 35 (`Composer.pendingSend`).

### Patch Changes

- Updated dependencies [e7f0e22]
  - @ykurilov/agent-chat-react@0.113.0
  - @ykurilov/agent-chat-flows@0.113.0
  - @ykurilov/agent-chat-sandbox@0.113.0

## 0.112.1

### Patch Changes

- @ykurilov/agent-chat-flows@0.112.1
  - @ykurilov/agent-chat-react@0.112.1
  - @ykurilov/agent-chat-sandbox@0.112.1

## 0.112.0

### Minor Changes

- ca34740: Пустых карточек ответа больше нет. Ответ без текста раньше рисовался одинаково — «Модель не дала ответа» или пустой карточкой, хотя причины разные.
  
  - Ответ, закрытый ради поправки на лету, показывает только свои шаги, без «Скопировать» и подписи модели. Если показать нечего, его нет в ленте совсем: продолжение — следующий ответ.
  - «Стоп» до первого слова — строка «Ответ остановлен до начала», обрыв связи или перезапуск до первого слова — «Ответ оборвался до начала». «Повторить» на месте. Остановленный на шагах ответ — шаги и отметка «Остановлено», без лишней строки.
  - Диктор говорит то же, что видно, и молчит у ответа, закрытого ради поправки.
  
  Договор скина 34: необязательное `AgentMessage.emptyText` — строка вместо ответа без текста (`""` — без строки, без копирования). Скины до 34 работают по `empty`, как раньше. Новые необязательные надписи `answerStoppedEmpty` и `answerInterruptedEmpty`. [Договор 34](docs/skin-v34.md).
  
  Ядро: ход ответа на поправку знает, какие закрытые ответы он продолжает — `continuedAnswerIds` (от ближнего к дальнему) в модели инструментов, в `prepareTurn` и в событии `turn-started`; у обычного хода поля нет. Приложение может считать результаты инструментов закрытого ответа своими для нового хода: `output.turnId` из `[model.turnId, ...model.continuedAnswerIds]`. Список считается по ветке хранилища (`continuedAnswerIdsOf(branch)`), поэтому «Повторить», «Переделать» и перезапуск дают тот же результат. История модели и кэш не меняются.

### Patch Changes

- Updated dependencies [ca34740]
  - @ykurilov/agent-chat-react@0.112.0
  - @ykurilov/agent-chat-flows@0.112.0
  - @ykurilov/agent-chat-sandbox@0.112.0

## 0.111.0

### Patch Changes

- @ykurilov/agent-chat-flows@0.111.0
  - @ykurilov/agent-chat-sandbox@0.111.0
  - @ykurilov/agent-chat-react@0.111.0

## 0.110.1

### Patch Changes

- @ykurilov/agent-chat-sandbox@0.110.1
  - @ykurilov/agent-chat-flows@0.110.1
  - @ykurilov/agent-chat-react@0.110.1

## 0.110.0

### Patch Changes

- Updated dependencies [73d5a7c]
  - @ykurilov/agent-chat-flows@0.110.0
  - @ykurilov/agent-chat-sandbox@0.110.0
  - @ykurilov/agent-chat-react@0.110.0

## 0.109.0

### Patch Changes

- Updated dependencies [be9f6aa]
  - @ykurilov/agent-chat-flows@0.109.0
  - @ykurilov/agent-chat-sandbox@0.109.0
  - @ykurilov/agent-chat-react@0.109.0

## 0.108.0

### Patch Changes

- Updated dependencies [b951be1]
  - @ykurilov/agent-chat-react@0.108.0
  - @ykurilov/agent-chat-flows@0.108.0
  - @ykurilov/agent-chat-sandbox@0.108.0

## 0.107.2

### Patch Changes

- Updated dependencies [4430082]
  - @ykurilov/agent-chat-flows@0.107.2
  - @ykurilov/agent-chat-sandbox@0.107.2
  - @ykurilov/agent-chat-react@0.107.2

## 0.107.1

### Patch Changes

- 2a3ac87: Шапка доски в колонке средней ширины (например, рядом с конструктором, ~575 px) показывает все кнопки значками и не прячет их в меню «Ещё»: в меню они уходят, только когда шапка уже 460 px.
- @ykurilov/agent-chat-flows@0.107.1
  - @ykurilov/agent-chat-react@0.107.1
  - @ykurilov/agent-chat-sandbox@0.107.1

## 0.107.0

### Minor Changes

- 9bd0d2b: - Доска сценария открывается читаемой: вся схема, если она помещается не мельче 75 %, иначе 75 % и на виду начало схемы (стартовое состояние у левого края). Раньше большая схема открывалась в 30–50 %. Новая настройка `initialZoom` у `FlowEditor` и `FlowTestChat`: `"readable"` (по умолчанию), `"fit"` — вся схема как раньше, или число (`1` — натуральный масштаб). «Весь граф» по-прежнему вписывает всю схему.
  - Одуванчик: шапка редактора сворачивает подписи и прячет второстепенные кнопки в меню «Ещё действия» по своей ширине, а не по ширине окна (container queries). Редактор во вкладке узкой страницы ведёт себя как на телефоне. Строка шапки растёт, если кнопки перенеслись на вторую строку.
  - Одуванчик: у всех кнопок шапки есть `aria-label` и `title`, даже когда подпись спрятана; у «Проверить граф» в имени и число ошибок.
  - Одуванчик: «Сохранено» — тихий статус с галочкой (`role="status"`), а не выключенная кнопка. Есть правки — кнопка «Сохранить», сбой — «Не сохранено». Фокус с нажатой кнопки переходит на статус.

### Patch Changes

- 811f761: - Строка инструмента показывает название действия от приложения (`title` инструмента): «Правка лид-магнита: готово» вместо «edit_lead_magnet: готово». Без `title` — служебное имя, как раньше. Одуванчик и Тандем.
  - Одуванчик на телефоне: карандаш правки сообщения и кнопки под ответом — цели касания 44 px; на узком экране «Повторить», «Переделать ответ» и «Изменить ответ» — значками с подсказкой, ряд не расползается на несколько строк. Активная стрелка отправки — жирная и в полную силу.
- Updated dependencies [9bd0d2b]
- Updated dependencies [5acc0c0]
  - @ykurilov/agent-chat-flows@0.107.0
  - @ykurilov/agent-chat-react@0.107.0
  - @ykurilov/agent-chat-sandbox@0.107.0

## 0.106.0

### Patch Changes

- 56f72c6: Enter во время набора через метод ввода (японский, китайский, корейский и т.п.) больше не сохраняет недописанное название чата, сценария и поля прогона.
- Updated dependencies [44c83ff]
- Updated dependencies [6fa576a]
  - @ykurilov/agent-chat-react@0.106.0
  - @ykurilov/agent-chat-flows@0.106.0
  - @ykurilov/agent-chat-sandbox@0.106.0

## 0.105.1

### Patch Changes

- bf28d28: Кнопки с текстом в поле ввода — фишки модели, рассуждений и инструментов и кнопки `secondary` в слоте `actions` — теперь видны на всех ширинах: фон и рамка вместо прозрачного фона и фона поля. То же для кнопок раздела касаний сценария.
- @ykurilov/agent-chat-flows@0.105.1
  - @ykurilov/agent-chat-react@0.105.1
  - @ykurilov/agent-chat-sandbox@0.105.1

## 0.105.0

### Minor Changes

- 804ed5f: Скин на `@ykurilov/ds-react` ^0.7.0: невидимая кнопка (`ghost`) только у кнопки-значка без текста, действия с текстом — с фоном или рамкой («Отмена», «Закрыть», «Повторить», «Тестовый чат», «Инструкция чата», «Открыть журнал», фишки выбора, карточки прогона и проверки). Строки состояний в панели доски — обычные строки с подсветкой. Переключатель «Песочница | Чаты людей» — `SegmentedControl` (роль `radio`). Обновление: прямую зависимость `@ykurilov/ds-react` в приложении поднять до `^0.7.0`.

### Patch Changes

- @ykurilov/agent-chat-flows@0.105.0
  - @ykurilov/agent-chat-react@0.105.0
  - @ykurilov/agent-chat-sandbox@0.105.0

## 0.104.0

### Minor Changes

- e59eb20: Доска сценария: раздел «Касания» в обзоре показывает действующие общие касания (`schedule.nudges`, иначе `nudges` сценария) и без «Дней и времени» и правит их там, где они действуют; «выключить» убирает их из обоих мест, выключение «Дней и времени» переносит их касания в касания сценария. Нода в режиме «Как у сценария» показывает получаемые касания. Договор скина: необязательные `FlowNudgesSection` и `FlowStateTimingProps.inheritedNudges` / `scheduleOn`. Обновление: все пакеты SDK одной версией.

### Patch Changes

- Updated dependencies [e59eb20]
  - @ykurilov/agent-chat-flows@0.104.0
  - @ykurilov/agent-chat-react@0.104.0
  - @ykurilov/agent-chat-sandbox@0.104.0

## 0.103.0

### Minor Changes

- 98f33ff: Поле ввода «Одуванчика» подсвечивается (пунктирная рамка) и показывает «Отпустите, чтобы прикрепить», пока над ним держат файл; текст поле не подсвечивает. Договор скина 33: необязательное `ChatSkin.spokenAnswer(markdown)` — скин убирает из текста для экранного диктора то, что прячет на экране (служебные блоки), и диктор читает то же, что видит человек. Скины без него работают как раньше. Обновление: все пакеты SDK одной версией.

### Patch Changes

- Updated dependencies [98f33ff]
  - @ykurilov/agent-chat-react@0.103.0
  - @ykurilov/agent-chat-flows@0.103.0
  - @ykurilov/agent-chat-sandbox@0.103.0

## 0.102.2

### Patch Changes

- 127e8bd: Документы SDK теперь ссылаются на открытый репозиторий дизайн-системы «Одуванчик» (https://github.com/ykurilov/YKDesignSystem): стандарт навигации NAVIGATION.md и решения DECISIONS.md. Скин требует `@ykurilov/ds-react@^0.6.3` и `@ykurilov/ds-tokens@^0.2.1` (в них добавлены ссылки на репозиторий и README). Обновление: все пакеты SDK одной версией; если у приложения прямые зависимости `@ykurilov/ds-react` и `@ykurilov/ds-tokens`, поднять их до `^0.6.3` и `^0.2.1`. Код не менялся.
- @ykurilov/agent-chat-flows@0.102.2
  - @ykurilov/agent-chat-react@0.102.2
  - @ykurilov/agent-chat-sandbox@0.102.2

## 0.102.1

### Patch Changes

- a62025c: Меню «…» на доске сценария на узком телефоне (390 px) больше не уходит за левый край экрана. Название приложения в шапке `AppShell` стало 14 px и помещается в панель 264 px. Скин Одуванчика теперь требует `@ykurilov/ds-react@^0.6.2`: там `Menu` с `align` переворачивается или сдвигается, если не влезает. Обновление: все пакеты SDK одной версией; если у приложения прямая зависимость `@ykurilov/ds-react`, поднять её до `^0.6.2`.
- Updated dependencies [c6f790d]
  - @ykurilov/agent-chat-flows@0.102.1
  - @ykurilov/agent-chat-react@0.102.1
  - @ykurilov/agent-chat-sandbox@0.102.1

## 0.102.0

### Patch Changes

- Updated dependencies [f43cc44]
  - @ykurilov/agent-chat-react@0.102.0
  - @ykurilov/agent-chat-flows@0.102.0
  - @ykurilov/agent-chat-sandbox@0.102.0

## 0.101.3

### Patch Changes

- Updated dependencies [a028c80]
  - @ykurilov/agent-chat-flows@0.101.3
  - @ykurilov/agent-chat-react@0.101.3
  - @ykurilov/agent-chat-sandbox@0.101.3

## 0.101.2

### Patch Changes

- @ykurilov/agent-chat-sandbox@0.101.2
  - @ykurilov/agent-chat-flows@0.101.2
  - @ykurilov/agent-chat-react@0.101.2

## 0.101.1

### Patch Changes

- @ykurilov/agent-chat-flows@0.101.1
  - @ykurilov/agent-chat-sandbox@0.101.1
  - @ykurilov/agent-chat-react@0.101.1

## 0.101.0

### Patch Changes

- Updated dependencies [7400938]
  - @ykurilov/agent-chat-react@0.101.0
  - @ykurilov/agent-chat-flows@0.101.0
  - @ykurilov/agent-chat-sandbox@0.101.0

## 0.100.1

### Patch Changes

- Updated dependencies [9933a5a]
  - @ykurilov/agent-chat-react@0.100.1
  - @ykurilov/agent-chat-flows@0.100.1
  - @ykurilov/agent-chat-sandbox@0.100.1

## 0.100.0

### Minor Changes

- 34dd7be: Новый AppShellChatWorkspace связывает историю SDK со стандартным AppShell Одуванчика (ds-react ≥0.6.0): история в groups, Новый чат в primaryAction, один main и стандартная мобильная навигация. Прежний ChatWorkspace совместим; renderWorkspace и appShellChatNavigation позволяют подключить существующую оболочку.
  
  ### Как обновить приложение
  
  Для нового экрана импортировать AppShellChatWorkspace из @ykurilov/agent-chat-skin-oduvanchik/chat и передать api и shell с brand/navigation/account/onSettings. Не ставить вокруг второй sidebar/main. Прежние ChatWorkspace/AgentChat можно оставить. Для своих компонентов настроек использовать ThemeSettings из ds-react ^0.6.0; отдельная кнопка темы не требуется. Полный контракт — docs/app-shell-chat.md.

### Patch Changes

- Updated dependencies [34dd7be]
  - @ykurilov/agent-chat-react@0.100.0
  - @ykurilov/agent-chat-flows@0.100.0
  - @ykurilov/agent-chat-sandbox@0.100.0

## 0.99.0

### Patch Changes

- Updated dependencies [5e688b2]
  - @ykurilov/agent-chat-react@0.99.0
  - @ykurilov/agent-chat-flows@0.99.0
  - @ykurilov/agent-chat-sandbox@0.99.0

## 0.98.1

### Patch Changes

- 54abd87: В расширенном поле «Через» показывается только если выбранная модель доступна у нескольких провайдеров. Общие заголовки menu.group, список и отметки картинок остаются; правило одинаково для широкого экрана и мобильного окна настроек.
  
  ### Как обновить приложение
  
  Обновить SDK-пакеты одной версией. Удалить временное CSS-правило скрытия .oduvanchik-via; menu.group сохранить. Новых настроек нет.
- @ykurilov/agent-chat-flows@0.98.1
  - @ykurilov/agent-chat-react@0.98.1
  - @ykurilov/agent-chat-sandbox@0.98.1

## 0.98.0

### Patch Changes

- Updated dependencies [bf919b6]
  - @ykurilov/agent-chat-flows@0.98.0
  - @ykurilov/agent-chat-react@0.98.0
  - @ykurilov/agent-chat-sandbox@0.98.0

## 0.97.2

### Patch Changes

- 5c38b5c: Выделение текста в сообщениях, коде и поле ввода контрастно в светлой и тёмной теме. Вместо цвета рамки используются нейтральные токены `--yk-ink` / `--yk-on-ink`, в обычном и встроенном CSS. Стили выделения ограничены чатом и порталами скина.
  
  ### Как обновить приложение
  
  Обновить установленные пакеты SDK одной версией. Удалить временное переопределение цвета выделения, если оно было добавлено из-за этого бага; остальные стили приложения сохранить. API и настройки прежние.
- @ykurilov/agent-chat-flows@0.97.2
  - @ykurilov/agent-chat-react@0.97.2
  - @ykurilov/agent-chat-sandbox@0.97.2

## 0.97.1

### Patch Changes

- Updated dependencies [bdb32b8]
  - @ykurilov/agent-chat-react@0.97.1
  - @ykurilov/agent-chat-flows@0.97.1
  - @ykurilov/agent-chat-sandbox@0.97.1

## 0.97.0

### Minor Changes

- ed2b0d0: Штатная правка текста готового ответа в обычном чате Next/Hono и «Одуванчика», включаемая приложением. Дополнительные поля передаются как JSON data; onAnswerEdited получает прежний/новый текст, оба id, владельца и чат. Происхождение правки сохраняется без передачи аннотации модели или браузеру.
  
  Как обновить приложение: включить серверный answerEditing: true и право chatCapabilities.answerEditing, передать AgentChat.answerEditor; для своих полей - renderFields, для журнала - onAnswerEdited. Старый пользовательский answerEditing совместим. Подробнее docs/answer-editing.md; хук повторяется в процессе, долговечная запись доступна для сверки после аварии.

### Patch Changes

- Updated dependencies [ed2b0d0]
  - @ykurilov/agent-chat-react@0.97.0
  - @ykurilov/agent-chat-flows@0.97.0
  - @ykurilov/agent-chat-sandbox@0.97.0

## 0.96.1

### Patch Changes

- @ykurilov/agent-chat-sandbox@0.96.1
  - @ykurilov/agent-chat-flows@0.96.1
  - @ykurilov/agent-chat-react@0.96.1

## 0.96.0

### Minor Changes

- c6be487: Server file drafts and a public composer helper for app panel parts; custom Oduvanchik add menus and non-file drop propagation; background notification after a new user message with attachments is stored. Existing integrations remain compatible.

### Patch Changes

- Updated dependencies [c6be487]
  - @ykurilov/agent-chat-react@0.96.0
  - @ykurilov/agent-chat-flows@0.96.0
  - @ykurilov/agent-chat-sandbox@0.96.0

## 0.95.3

### Patch Changes

- 3f58d7a: Publish fresh compiled approval controls and waiting labels. Version 0.95.2 accidentally contained older build artifacts; use 0.95.3 or later for the early-approval fix. Releases now rebuild package artifacts immediately before publishing even when source verification is cached.
- Updated dependencies [3f58d7a]
  - @ykurilov/agent-chat-react@0.95.3
  - @ykurilov/agent-chat-flows@0.95.3
  - @ykurilov/agent-chat-sandbox@0.95.3

## 0.95.2

### Patch Changes

- d5fdd6f: Block tool approval decisions until the active turn finishes, expose waitingForTurn for custom cards, and explain the wait in the standard skins.
- Updated dependencies [d5fdd6f]
  - @ykurilov/agent-chat-react@0.95.2
  - @ykurilov/agent-chat-flows@0.95.2
  - @ykurilov/agent-chat-sandbox@0.95.2

## 0.95.1

### Patch Changes

- @ykurilov/agent-chat-flows@0.95.1
  - @ykurilov/agent-chat-sandbox@0.95.1
  - @ykurilov/agent-chat-react@0.95.1

## 0.95.0

### Minor Changes

- 36bb358: Навигация и вкладки по умолчанию нейтральные: скин подключает `@ykurilov/ds-react@^0.5.0`, выбранный чат выделяется `--yk-surface-3`. Вкладки - серые плашки без оранжевой черты; фокус остаётся акцентным. `Menu` непосредственно в `AppShell.footer` занимает ширину разделов и в свёрнутом виде.
  
  ### Как обновить приложение
  
  Обновите все пакеты SDK одной версией и прямую зависимость приложения `@ykurilov/ds-react` до `^0.5.0`; `ds-tokens@^0.2.0` совместим. Уберите только дублирующие серое выделение CSS-переопределения выбранного пункта и вкладок. В нижний слот передавайте непосредственно `Menu`, кнопку аккаунта - в `trigger`; обход `.yk-menu-anchor` больше не требуется. API чата и навигации прежние. Проверьте обе темы, раскрытую/свёрнутую навигацию и вкладки. [Контракт скина](https://github.com/ykurilov/agent-chat-sdk/blob/main/skins/oduvanchik/README.md#нейтральная-навигация).

### Patch Changes

- @ykurilov/agent-chat-flows@0.95.0
  - @ykurilov/agent-chat-react@0.95.0
  - @ykurilov/agent-chat-sandbox@0.95.0

## 0.94.0

### Patch Changes

- @ykurilov/agent-chat-flows@0.94.0
  - @ykurilov/agent-chat-react@0.94.0
  - @ykurilov/agent-chat-sandbox@0.94.0

## 0.93.0

### Patch Changes

- @ykurilov/agent-chat-flows@0.93.0
  - @ykurilov/agent-chat-sandbox@0.93.0
  - @ykurilov/agent-chat-react@0.93.0

## 0.92.0

### Minor Changes

- 6b9b6ba: Avoid downloading unchanged history after watch opens with a subscribe-before-verify handshake; retain legacy fallback. Add static SSR text and labels-only entries, optional hasMessages and hasChatMessages fallback, and a PostgreSQL usage date index. Existing interactive skin and editor entries remain unchanged.
  
  Migration: update all SDK packages together. Use @ykurilov/agent-chat-skin-oduvanchik/text for static saved Markdown (no interactive copy/diagram/demo), /text/styles.css for scoped standalone styles, @ykurilov/agent-chat-flows/labels for dictionaries, and hasChatMessages(storage, chatId) after authorization. Server history verification still reads the snapshot. App-owned model-menu requests are unchanged. Full contract: https://github.com/ykurilov/agent-chat-sdk/blob/main/docs/loading-performance.md.

### Patch Changes

- Updated dependencies [6b9b6ba]
  - @ykurilov/agent-chat-react@0.92.0
  - @ykurilov/agent-chat-flows@0.92.0
  - @ykurilov/agent-chat-sandbox@0.92.0

## 0.91.0

### Minor Changes

- 7124648: В расширенном композере Одуванчика фишка рассуждений поддерживает `composerOptions.reasoningChip: "icon"`: только мозг и стрелка, с локализованным выбранным уровнем в подсказке и имени для экранного диктора. Заголовки и пункты меню сохраняются; выбор и блокировка во время ответа работают как прежде. Без настройки или при `"label"` видимая подпись остаётся.
  
  ### Как обновить приложение
  
  Обновить все используемые пакеты SDK одной версией и передать `composerOptions={{ variant: "extended", reasoningChip: "icon" }}` в `AgentChat`, `ChatWorkspace` либо настройки чата `AgentPanel`. Подписи `ChatLabelsProvider` оставлять заполненными. Серверных изменений и миграций не требуется.

### Patch Changes

- Updated dependencies [7124648]
  - @ykurilov/agent-chat-react@0.91.0
  - @ykurilov/agent-chat-flows@0.91.0
  - @ykurilov/agent-chat-sandbox@0.91.0

## 0.90.0

### Patch Changes

- Updated dependencies [302ab32]
  - @ykurilov/agent-chat-flows@0.90.0
  - @ykurilov/agent-chat-sandbox@0.90.0
  - @ykurilov/agent-chat-react@0.90.0

## 0.89.1

### Patch Changes

- df67bea: Панель чата Одуванчика сохраняет размер текста приложения и на широком мониторе: лента внутри AgentPanel использует --yk-studio-body-size вместо принудительных 16px. Размер поля ввода настраивается через --yk-studio-composer-size. Высота шапки и кнопок панели — --yk-studio-panel-header-height (по умолчанию 57px) и --yk-studio-panel-control-size (44px). На сенсорных экранах кнопки остаются не меньше 44px, а поле на узком экране — не меньше 16px против автозума iOS. Работает и с embedded.css.
  
  Как обновить приложение: обновить все пакеты SDK одной версией. Для компактной шапки задать переменные на родителе панели: --yk-studio-body-size:14px; --yk-studio-composer-size:14px; --yk-studio-panel-header-height:36px; --yk-studio-panel-control-size:28px. Полноэкранный чат без настроек не меняется. Подробности — README скина, «Плотность панели в приложении».
- @ykurilov/agent-chat-flows@0.89.1
  - @ykurilov/agent-chat-react@0.89.1
  - @ykurilov/agent-chat-sandbox@0.89.1

## 0.89.0

### Patch Changes

- Updated dependencies [ca13a59]
  - @ykurilov/agent-chat-react@0.89.0
  - @ykurilov/agent-chat-sandbox@0.89.0
  - @ykurilov/agent-chat-flows@0.89.0

## 0.88.0

### Patch Changes

- Updated dependencies [d3cc8bf]
  - @ykurilov/agent-chat-flows@0.88.0
  - @ykurilov/agent-chat-react@0.88.0
  - @ykurilov/agent-chat-sandbox@0.88.0

## 0.87.14

### Patch Changes

- Updated dependencies [5fa2084]
  - @ykurilov/agent-chat-flows@0.87.14
  - @ykurilov/agent-chat-react@0.87.14
  - @ykurilov/agent-chat-sandbox@0.87.14

## 0.87.13

### Patch Changes

- f2dcb96: Редактор сохраняет неактивные черновики видов условия до размонтирования или загрузки JSON; возврат к прежнему виду восстанавливает введённое. Поля «Узнать о человеке» свёрнуты в строку с количеством выбранных. Панель принимает подписи инструментов из `catalog.toolLabels`; словарь поддерживает `editor.statePanel.tagsHint`, `noSideQuestionsHint` и `learnSummary`.
  
  ### Как обновить приложение
  
  Обновить установленные пакеты SDK вместе. Для русских названий передать `catalog.toolLabels` (ID → подпись), для пояснений - необязательные поля словаря через прежний `FlowLabelsProvider`. В штатных скинах дополнительные действия не требуются. ID инструментов, формат JSON и runtime прежние, миграций нет. Неактивные черновики не записываются на сервер.
- Updated dependencies [f2dcb96]
  - @ykurilov/agent-chat-flows@0.87.13
  - @ykurilov/agent-chat-react@0.87.13
  - @ykurilov/agent-chat-sandbox@0.87.13

## 0.87.12

### Patch Changes

- 4c1ac4c: Swift: компактное меню композера держит уровни размышлений на первом экране, а модели открывает отдельным списком. Идентификаторы пунктов уровней и моделей доступны UI-тестам. Подтверждение и предупреждение о кэше сохранены.
  
  Веб: кнопка открытия панели сохраняет контраст текста при наведении, используя вторую поверхность своей палитры. Общие стили Тандема не меняются. Обновление веб-приложения ничего не требует; собственную обходную кнопку при желании заменить штатной.
  
  ### Как обновить приложение
  
  Обновить Swift-пакет. Публичный API прежний. В UI-тестах список моделей открывает `executor-models`, выбор модели - `executor-model-<id>`, возврат - `executor-models-back`. Уровни имеют прежние `executor-reasoning-<level>` и доступны сразу. Отдельный picker и сервер не меняются.
- @ykurilov/agent-chat-flows@0.87.12
  - @ykurilov/agent-chat-react@0.87.12
  - @ykurilov/agent-chat-sandbox@0.87.12

## 0.87.11

### Patch Changes

- @ykurilov/agent-chat-sandbox@0.87.11
  - @ykurilov/agent-chat-flows@0.87.11
  - @ykurilov/agent-chat-react@0.87.11

## 0.87.10

### Patch Changes

- fa9ddf2: Полноэкранный веб-чат учитывает видимую область браузера при экранной клавиатуре. Новый ChatAppViewport удерживает навигацию и поле ввода в доступной области, сокращает ленту и возвращает прокрутку документа при уходе со страницы. Штатные скины учитывают клавиатуру и нижнюю safe area; размер шрифта поля на телефоне предотвращает дополнительное увеличение при фокусе.
  
  Как обновить приложение: обновить установленные пакеты SDK одной версией. Вместо внешней оболочки h-dvh с прокруткой вокруг ChatWorkspace использовать ChatAppViewport с header для навигации. Импорт доступен из agent-chat-react и agent-chat-skin-oduvanchik/chat. Убрать дублирующие вычитания высоты клавиатуры; не запрещать pinch zoom. Точный контракт, требования к родителям и границы проверки - docs/mobile-viewport.md. Встроенные в обычную страницу блоки не блокируют документ.
  
  Swift: стандартное пояснение подтверждения говорит «После изменения настроек…» и подходит как для модели, так и для уровня размышлений. Пользовательское предупреждение хоста не меняется. Сервер, протокол и схема хранения прежние.
- Updated dependencies [fa9ddf2]
  - @ykurilov/agent-chat-react@0.87.10
  - @ykurilov/agent-chat-flows@0.87.10
  - @ykurilov/agent-chat-sandbox@0.87.10

## 0.87.9

### Patch Changes

- @ykurilov/agent-chat-flows@0.87.9
  - @ykurilov/agent-chat-sandbox@0.87.9
  - @ykurilov/agent-chat-react@0.87.9

## 0.87.8

### Patch Changes

- 5fed519: Панель агента получает публичные команды `useAgentPanel().showChat()` и `.focusComposer()`. Первая открывает текущий чат и закрывает список; вторая дополнительно запрашивает фокус, в том числе когда панель открыта. Черновик, текущий чат и ответ сохраняются. Оба штатных скина обрабатывают повторные запросы.
  
  Одуванчик получает готовый изолированный CSS `@ykurilov/agent-chat-skin-oduvanchik/embedded.css`: хосту не требуется Tailwind, сброс и переменные ограничены элементами скина, включая его меню и диалоги. Старый `styles.css` сохраняется для существующих страниц.
  
  Peer React/React DOM допускает исправленные версии 19.0.1, 19.1.2 и 19.2.1+, optional peer Vitest для `/storage-contract` допускает 3.2, 4 и 5. Для обычного сервера Vitest не требуется.
  
  ### Как обновить приложение
  
  Обновить все установленные `@ykurilov/agent-chat-*` вместе. В приложении убрать поиск кнопки «К чату» и программный клик: в обработчике «Изменить с ИИ…» вызвать `focusComposer()` из `useAgentPanel()`.
  
  Для панели в приложении без Tailwind заменить импорт `/styles.css` на `import "@ykurilov/agent-chat-skin-oduvanchik/embedded.css"`. Убрать Tailwind/preflight и глобальный CSS Тандема, добавленные только ради панели, соответствующие `@source` и обходные сбросы стилей. Собственные стили приложения сохранить. Для тёмной темы установить `data-theme="dark"` на `html` (или на общий предок панели и порталов). Этот файл подключается вместо глобального варианта, не вместе с ним.
  
  Собственный `AgentPanelSkin` может обрабатывать новый необязательный `focusRequest`: при изменении, когда панель открыта и список закрыт, фокусировать поле. Старые скины без этого пропса компилируются; команды фокуса в них требуют такого обработчика.
- Updated dependencies [5fed519]
  - @ykurilov/agent-chat-react@0.87.8
  - @ykurilov/agent-chat-flows@0.87.8
  - @ykurilov/agent-chat-sandbox@0.87.8

## 0.87.7

### Patch Changes

- e043137: Накопленный разговор приходит по SSE без паузы pollMs между отдельными событиями. Сервер ограничивает очередь по байтам и продолжает выдачу при чтении клиентом. Swift применяет быстрые события пачками, сохраняя кэш и обновляя ленту один раз на пачку. Живой ответ продолжает появляться по мере генерации.
  
  Как обновить приложение: обновите все пакеты SDK и Swift-пакет до 0.87.7. Публичные API, формат change-событий, настройки и схема хранения не меняются. Новая версия сервера совместима с прежними клиентами.
- @ykurilov/agent-chat-sandbox@0.87.7
  - @ykurilov/agent-chat-flows@0.87.7
  - @ykurilov/agent-chat-react@0.87.7

## 0.87.6

### Patch Changes

- 9323938: На iPhone конец длинной диктовки, включая промежуточные слова, остаётся виден в поле ввода. Ручная прокрутка вверх приостанавливает слежение до возврата вниз. После «Стоп» первое касание для допечатки ставит курсор в конец, сохраняя намеренный курсор и выделение в середине. Высота композера и положение ленты во время диктовки сохраняются.
  
  Как обновить приложение: обновите Swift-пакет до 0.87.6. API распознавателя и композера не меняется, серверных изменений и миграций нет.
- @ykurilov/agent-chat-flows@0.87.6
  - @ykurilov/agent-chat-react@0.87.6
  - @ykurilov/agent-chat-sandbox@0.87.6

## 0.87.5

### Patch Changes

- @ykurilov/agent-chat-sandbox@0.87.5
  - @ykurilov/agent-chat-flows@0.87.5
  - @ykurilov/agent-chat-react@0.87.5

## 0.87.4

### Patch Changes

- 51af070: Swift AgentChatOduvanchik: ряд кнопок композера соответствует утверждённой раскладке. Слева плюс вложений и необязательный выбор модели с текущей силой размышлений, справа микрофон рядом с отправкой. Кнопка отмены диктовки появляется только во время сессии и не оставляет пустой слот. Стрелка отправки сохраняет контраст в выключенном состоянии. Текст остаётся на всю ширину над кнопками, резерв шести строк и защита курсора/IME сохранены.
  
  Для своего экрана передайте `modelSelection: AgentChatComposerModelSelection(state:enabled:showReasoning:warning:onChange:)` в `AgentChatComposer`; по умолчанию nil. Текущий reasoning виден в подписи независимо от showReasoning, который включает отдельный выбор силы. В готовом `AgentChatView` параметр `modelPickerInComposer: true` переносит существующий выбор из шапки в композер. Старые вызовы, распознаватель, сервер и хранилище не меняются.
- @ykurilov/agent-chat-flows@0.87.4
  - @ykurilov/agent-chat-react@0.87.4
  - @ykurilov/agent-chat-sandbox@0.87.4

## 0.87.3

### Patch Changes

- @ykurilov/agent-chat-flows@0.87.3
  - @ykurilov/agent-chat-sandbox@0.87.3
  - @ykurilov/agent-chat-react@0.87.3

## 0.87.2

### Patch Changes

- @ykurilov/agent-chat-flows@0.87.2
  - @ykurilov/agent-chat-sandbox@0.87.2
  - @ykurilov/agent-chat-react@0.87.2

## 0.87.1

### Patch Changes

- @ykurilov/agent-chat-flows@0.87.1
  - @ykurilov/agent-chat-sandbox@0.87.1
  - @ykurilov/agent-chat-react@0.87.1

## 0.87.0

### Patch Changes

- @ykurilov/agent-chat-flows@0.87.0
  - @ykurilov/agent-chat-sandbox@0.87.0
  - @ykurilov/agent-chat-react@0.87.0

## 0.86.1

### Patch Changes

- @ykurilov/agent-chat-flows@0.86.1
  - @ykurilov/agent-chat-sandbox@0.86.1
  - @ykurilov/agent-chat-react@0.86.1

## 0.86.0

### Patch Changes

- @ykurilov/agent-chat-flows@0.86.0
  - @ykurilov/agent-chat-sandbox@0.86.0
  - @ykurilov/agent-chat-react@0.86.0

## 0.85.0

### Patch Changes

- @ykurilov/agent-chat-flows@0.85.0
  - @ykurilov/agent-chat-sandbox@0.85.0
  - @ykurilov/agent-chat-react@0.85.0

## 0.84.0

### Patch Changes

- @ykurilov/agent-chat-flows@0.84.0
  - @ykurilov/agent-chat-sandbox@0.84.0
  - @ykurilov/agent-chat-react@0.84.0

## 0.83.3

### Patch Changes

- @ykurilov/agent-chat-sandbox@0.83.3
  - @ykurilov/agent-chat-flows@0.83.3
  - @ykurilov/agent-chat-react@0.83.3

## 0.83.2

### Patch Changes

- @ykurilov/agent-chat-flows@0.83.2
  - @ykurilov/agent-chat-sandbox@0.83.2
  - @ykurilov/agent-chat-react@0.83.2

## 0.83.1

### Patch Changes

- 67062a2: У формы правки сообщения одна рамка: акцент и мягкое кольцо появляются только при фокусе внутри формы. У textarea больше нет второй внутренней рамки от общего focus-visible; индикаторы клавиатурного фокуса кнопок сохранены. Изменения кода приложения не требуются, обновите все установленные пакеты SDK одной версией.
- @ykurilov/agent-chat-flows@0.83.1
  - @ykurilov/agent-chat-react@0.83.1
  - @ykurilov/agent-chat-sandbox@0.83.1

## 0.83.0

### Patch Changes

- @ykurilov/agent-chat-flows@0.83.0
  - @ykurilov/agent-chat-sandbox@0.83.0
  - @ykurilov/agent-chat-react@0.83.0

## 0.82.1

### Patch Changes

- 9cbc2e2: Поправки во время ответа работают в Одуванчике: во всех видах поля отправка остаётся рядом со Стопом. Ожидающая поправка видна с пометкой, которая исчезает после применения. Выбор модели и вложений во время хода остаётся заблокированным.
  
  Как обновить приложение: обновите установленные пакеты SDK одной версией. Дополнительный флаг или своя композиция не требуются; `steering={false}` по-прежнему выключает функцию. Серверное право `steer` сохраняет силу.
- @ykurilov/agent-chat-flows@0.82.1
  - @ykurilov/agent-chat-react@0.82.1
  - @ykurilov/agent-chat-sandbox@0.82.1

## 0.82.0

### Patch Changes

- @ykurilov/agent-chat-sandbox@0.82.0
  - @ykurilov/agent-chat-flows@0.82.0
  - @ykurilov/agent-chat-react@0.82.0

## 0.81.0

### Patch Changes

- Updated dependencies [038b6e2]
- Updated dependencies [58204d2]
  - @ykurilov/agent-chat-react@0.81.0
  - @ykurilov/agent-chat-sandbox@0.81.0
  - @ykurilov/agent-chat-flows@0.81.0

## 0.80.1

### Patch Changes

- @ykurilov/agent-chat-flows@0.80.1
  - @ykurilov/agent-chat-sandbox@0.80.1
  - @ykurilov/agent-chat-react@0.80.1

## 0.80.0

### Patch Changes

- @ykurilov/agent-chat-flows@0.80.0
  - @ykurilov/agent-chat-sandbox@0.80.0
  - @ykurilov/agent-chat-react@0.80.0

## 0.79.1

### Patch Changes

- Updated dependencies [7d5d652]
  - @ykurilov/agent-chat-flows@0.79.1
  - @ykurilov/agent-chat-react@0.79.1
  - @ykurilov/agent-chat-sandbox@0.79.1

## 0.79.0

### Patch Changes

- @ykurilov/agent-chat-flows@0.79.0
  - @ykurilov/agent-chat-sandbox@0.79.0
  - @ykurilov/agent-chat-react@0.79.0

## 0.78.0

### Minor Changes

- 8edae2e: Добавлен официальный скин редактора сценариев Одуванчик: `/flows` с `oduvanchikFlowEditorSkin` и отдельный `/flows/styles.css`. Полный договор FlowEditorSkin v1, включая общие переходы, дни, условия, проверку, JSON, перенос версий и рамку тестового чата. Элементы управления из опубликованного ds-react, значки Phosphor. Явный Тандем сохраняется.
  
  ### Как обновить приложение
  
  Обновите используемые пакеты SDK одной версией. В клиентском модуле редактора замените импорт `tandemFlowEditorSkin` из `@ykurilov/agent-chat-skin-tandem/flows` на `oduvanchikFlowEditorSkin` из `@ykurilov/agent-chat-skin-oduvanchik/flows` и значение `skin`. `FlowEditor`/`FlowTestChat` остаются из `@ykurilov/agent-chat-flows/react`, метки и все свойства прежние. Для чата внутри `testChat.renderChat` используйте `AgentChat` из `/chat` скина Одуванчика. Подключите `/flows/styles.css` после базового `/styles.css` скина, в том числе на странице только с редактором; сохраните Tailwind `@source` на dist скина. Приложению с редактором нужен пакет flows (optional peer); обычному `/chat` он не нужен. Проверьте общие переходы, сохранение, readOnly, тестовый чат и обе темы. JSON, runtime, судья и подтверждения не меняются; миграций данных нет.

### Patch Changes

- @ykurilov/agent-chat-flows@0.78.0
  - @ykurilov/agent-chat-react@0.78.0
  - @ykurilov/agent-chat-sandbox@0.78.0

## 0.77.0

### Patch Changes

- @ykurilov/agent-chat-sandbox@0.77.0
  - @ykurilov/agent-chat-react@0.77.0

## 0.76.0

### Patch Changes

- @ykurilov/agent-chat-react@0.76.0
  - @ykurilov/agent-chat-sandbox@0.76.0

## 0.75.0

### Minor Changes

- dfb9869: Необязательные `AgentChat.header` и `AgentChat.completion`: приложение задаёт шапку и свой итог. Итог появляется после успешно загруженной истории, когда ход свободен, скрывает поле без сброса черновика и не меняет серверное состояние. Во время ответа или активного голосового ввода управление остановкой доступно. Новые слоты Layout описаны в договоре скина 31.
  
  В «Одуванчике» общая колонка DS 730px для шапки, переписки и поля; действия видны при наведении/фокусе и всегда на touch; поле 26–160px и круглые кнопки 40px. Используются готовые ChatHeader/ChatProgress/CompletionCard из DS, без копирования компонентов. Явный Тандем поддерживает необязательные слоты в своём оформлении.
  
  ### Как обновить приложение
  
  Обновите используемые пакеты SDK одной версией. Скин «Одуванчик» использует ds-react ^0.3.0 и ds-tokens ^0.2.0, отдельного CSS-импорта сверх CSS скина не требуется. Для прямых импортов ChatProgress/CompletionCard добавьте в зависимости приложения `@ykurilov/ds-react ^0.3.0`, `@ykurilov/ds-tokens ^0.2.0` и `@phosphor-icons/react ^2.1.10`. Новые свойства необязательны. Приложение передаёт `header={{ title, aside }}` и `completion={<CompletionCard .../>}`; снятие `completion` возвращает поле с прежним черновиком. Слова, статусы и действия принадлежат приложению; английские имена статусов задайте через `statusNames`. Без новых свойств дополнительных действий нет. Для собственного скина — поддержка Layout.header/completion по docs/skin-v31.md.

### Patch Changes

- Updated dependencies [dfb9869]
  - @ykurilov/agent-chat-react@0.75.0
  - @ykurilov/agent-chat-sandbox@0.75.0

## 0.74.0

### Minor Changes

- 3140c17: Одуванчик получил композицию «Студия» и отдельный вход /sandbox с оформлением песочницы по умолчанию. Чат и журнал прокручиваются независимо; приветствие появляется только в загруженном пустом чате. В договорах скинов добавлены необязательные empty и busy, прежние скины совместимы. История песочницы сохраняет признаки транспорта, поэтому чат без фона не опрашивает несуществующий /tasks.
  
  ### Как обновить приложение
  
  Обновить все пакеты SDK одной версией. Для песочницы импортировать AgentSandbox из @ykurilov/agent-chat-skin-oduvanchik/sandbox, убрать прежние явные скины Тандема и подключить один CSS Одуванчика. У контейнера задать высоту и min-height: 0 у flex/grid-предков. Для сохранения Тандема оставить его импорты, явные скины и CSS. Сервер, доступ и данные не меняются. Подробности: https://github.com/ykurilov/agent-chat-sdk/blob/main/skins/oduvanchik/README.md

### Patch Changes

- Updated dependencies [3140c17]
  - @ykurilov/agent-chat-react@0.74.0
  - @ykurilov/agent-chat-sandbox@0.74.0

## 0.73.0

### Patch Changes

- @ykurilov/agent-chat-react@0.73.0

## 0.72.0

### Minor Changes

- 98d2038: Стандартный вход SDK `@ykurilov/agent-chat-skin-oduvanchik/chat`: AgentChat, ChatWorkspace и AgentPanel используют Одуванчик без skin; явно выбранный скин имеет приоритет. Низкоуровневый React API сохраняет обязательный skin.
  
  Исправлено поле скрытой панели: нулевой замер больше не схлопывает строку ввода, при фокусе высота пересчитывается.
  
  Как обновить приложение: обновить все пакеты SDK одной версией, заменить импорт экранов на /chat, убрать явный Тандем и подключить CSS Одуванчика. Одно обновление пакетов не меняет оформление старого приложения. Сервер и данные прежние. Административные расширения остаются на Тандеме; отправка поправок во время ответа в Одуванчике пока не поддерживается.

### Patch Changes

- @ykurilov/agent-chat-react@0.72.0

## 0.71.1

### Patch Changes

- 07589c1: Phosphor во вложенных Markdown, уведомлениях, меню и диалогах Одуванчика. Сохраняются безопасная разметка, копирование, клавиатура, focus trap и возврат фокуса; скин Тандема не меняется. После обновления SDK пересобрать приложение и убрать временные переопределения значков; дополнительных настроек и миграций нет.
- Updated dependencies [519914e]
  - @ykurilov/agent-chat-react@0.71.1

## 0.71.0

### Minor Changes

- 8b8c651: Новый скин Одуванчик: нейтральные поверхности, Phosphor, сфера работы агента, светлая и тёмная темы, телефон. Договор ChatSkin v28, список чатов, панель агента и экран памяти.
- 8b8c651: Три вида поля Одуванчик: сжатое, обычное и расширенное. Настройки модели/провайдера/рассуждений из каталога, цена и метки, инструменты приложения, шторка телефона. Сфера и токены из опубликованных ds-react/ds-tokens. Необязательный договор скина v29, сохранение уровня ответа для подписи в истории.

### Patch Changes

- Updated dependencies [8b8c651]
  - @ykurilov/agent-chat-react@0.71.0

## Следующий выпуск

Первый выпуск скина Одуванчик (minor): ChatSkin v29, светлая/тёмная и системная тема, телефон, сфера, Phosphor, карточки шагов и подтверждений, поле ввода. Ограничения переноса описаны в README.

Три вида поля: compact/standard/extended; каталог моделей с группами/ценой/метками, шторка телефона, управление отображением мыслей и инструменты приложения. Сфера и переменные из опубликованных ds-react/ds-tokens 0.1.0, локальные копии удалены.
