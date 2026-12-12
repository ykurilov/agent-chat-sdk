# Договор скина, версия 41

Ответ, который дописала запасная модель, помечен. Новое необязательное поле `AgentMessage.fallbackModel` и надпись `answeredByFallbackModel` в словаре. Скины прежних версий работают без изменений: пометки у них не видно.

Зачем. У модели бывает один провайдер. Он упал, кончились деньги или модель замолчала — ядро доводит ход до конца другой моделью (`agent.modelFallback`). Ответ пришёл, но написала его не та модель, что выбрана. Человек должен это видеть, админ — понимать почему.

## Откуда экран знает

Ядро пишет в такой ответ часть `data-model-fallback`: `modelId`, `providerId`, `reasoning`, `fromModelId`, `fromProviderId`, `reason` и `details`. Она идёт клиенту в живом потоке и хранится с ответом в базе, поэтому видна и после перезагрузки. В запрос к модели не попадает. Без права `modelDetails` пометка приходит пустой (`data: {}`), `reason` и `details` — только с правом `errorDetails`.

## Поле `fallbackModel`

- `{ name?: string; reason?: string }` — есть только у ответа с пометкой.
- `name` — имя модели по каталогу меню моделей, иначе её id. Нет, если приложение скрывает модели.
- `reason` — почему ушли с основной: `overloaded`, `rate_limited`, `insufficient_funds`, `invalid_key`, `no_reply`, `model_not_found`, `access_refused`, `paused`. Приходит только с правом `errorDetails` и показывается только в подробном виде (`answerDetails`), для админа.

## Надпись

- `answeredByFallbackModel` — «Ответила запасная модель» / «Answered by a backup model».
- Необязательна в своём словаре: без неё берётся русская или английская по `locale`.

## Что делает скин

```tsx
{fallbackModel && (
  <p data-fallback-model title={fallbackModel.reason}>
    {fallbackModel.name ? `${labels.answeredByFallbackModel}: ${fallbackModel.name}` : labels.answeredByFallbackModel}
  </p>
)}
```

## Одуванчик и Тандем

Обе темы показывают под ответом тихую серую строку «Ответила запасная модель: имя». В подробном виде причина — подсказкой при наведении.
