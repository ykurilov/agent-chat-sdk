// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ComposerAttachments, ModelChoiceView } from "@ykurilov/agent-chat-react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RassvetComposer } from "../src/composer";
import { setupBrowserStubs } from "./browser-stubs";

setupBrowserStubs();
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

type Props = ComponentProps<typeof RassvetComposer>;
const composer = (props: Partial<Props>) => (
  <>
    <p id="why" tabIndex={-1}>
      Лимит
    </p>
    <RassvetComposer value="" onValueChange={vi.fn()} onSubmit={vi.fn()} busy={false} onStop={vi.fn()} {...props} />
  </>
);
const field = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Сообщение агенту" });
const attachments = (items: ComposerAttachments["items"], override: Partial<ComposerAttachments> = {}): ComposerAttachments => ({
  items,
  onAddFiles: vi.fn(),
  onRemove: vi.fn(),
  accept: "image/png,.pdf",
  ...override,
});

describe("поле ввода «Рассвета»", () => {
  it("отправка остановлена: поле выключено, связано с причиной, фокус уходит на неё и возвращается", () => {
    const { rerender } = render(composer({ value: "Текст", canSubmit: true }));
    field().focus();
    rerender(composer({ value: "Текст", canSubmit: false, sendingBlocked: true, sendingBlockedReasonId: "why" }));
    expect(field().matches(":disabled")).toBe(true);
    expect(field().getAttribute("aria-describedby")).toBe("why");
    expect(document.activeElement?.id).toBe("why");
    rerender(composer({ value: "Текст", canSubmit: true }));
    expect(document.activeElement).toBe(field());
  });

  it("пока агент отвечает, Enter отправляет поправку, только если это разрешено", () => {
    const onSubmit = vi.fn();
    const { rerender } = render(composer({ value: "Короче", busy: true, onSubmit }));
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();
    rerender(composer({ value: "Короче", busy: true, canSteer: true, onSubmit }));
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("файлы: ход загрузки, повтор, удаление; один готовый файл без текста можно отправить", () => {
    const onRetry = vi.fn();
    const onSubmit = vi.fn();
    const loading = attachments([
      { id: "1", name: "счёт.pdf", kind: "file", status: "uploading", progress: 0.4 },
      { id: "2", name: "акт.pdf", kind: "file", status: "error", onRetry },
    ]);
    const { rerender } = render(composer({ attachments: loading }));
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("40");
    fireEvent.click(screen.getByRole("button", { name: /Повторить.*акт\.pdf/ }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: /Убрать счёт\.pdf/ }));
    expect(loading.onRemove).toHaveBeenCalledWith("1");

    rerender(composer({ attachments: attachments([{ id: "1", name: "счёт.pdf", kind: "file", status: "ready" }]), canSubmit: true, onSubmit }));
    const send = screen.getAllByRole<HTMLButtonElement>("button", { name: "Отправить" }).find((button) => !button.disabled);
    fireEvent.click(send!);
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("отправка ждёт загрузку: второе нажатие не отправляет, ожидание можно отменить", () => {
    const onSubmit = vi.fn();
    const onCancel = vi.fn();
    render(composer({ value: "Текст", canSubmit: true, onSubmit, pendingSend: { onCancel } }));
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Не отправлять" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["connecting", "Подключаю микрофон", true],
    ["listening", "Слушаю", true],
    ["stopping", "Заканчиваю диктовку", false],
  ] as const)("диктовка %s: состояние словами, нажатие доходит, только когда оно что-то меняет", (state, words, pressable) => {
    const onToggle = vi.fn();
    render(composer({ voice: { state, onToggle } }));
    expect(screen.getByText(new RegExp(words))).toBeTruthy();
    fireEvent.click(document.querySelector("[data-mic]")!);
    expect(onToggle).toHaveBeenCalledTimes(pressable ? 1 : 0);
  });

  it("диктовка: начать, текст приводят в порядок, отказ", () => {
    const onToggle = vi.fn();
    const { rerender } = render(composer({ voice: { state: "idle", onToggle } }));
    fireEvent.click(screen.getByRole("button", { name: "Надиктовать" }));
    expect(onToggle).toHaveBeenCalledTimes(1);
    rerender(composer({ voice: { state: "idle", polishing: true, onToggle } }));
    expect(screen.getByText("Привожу текст в порядок")).toBeTruthy();
    rerender(composer({ voice: { state: "idle", error: "Нет микрофона", onToggle } }));
    expect(screen.getByText("Нет микрофона")).toBeTruthy();
  });

  it("«Стоп» один: пустое поле — в самом поле, готовая поправка — рядом с отправкой", () => {
    const onStop = vi.fn();
    const stops = () => screen.getAllByRole("button", { name: /Остановить/ });
    const { rerender } = render(composer({ busy: true, onStop }));
    expect(stops()).toHaveLength(1);
    rerender(composer({ busy: true, value: "Короче", onStop }));
    expect(stops()).toHaveLength(1);
    rerender(composer({ busy: true, value: "Короче", canSteer: true, onStop }));
    expect(stops()).toHaveLength(1);
    fireEvent.click(stops()[0]!);
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  const noModels: ModelChoiceView = { providers: [], current: { providerId: "one", modelId: "a" }, onChange: vi.fn(), reasoningLevels: [], reasoning: "", onReasoningChange: vi.fn() };

  it("список моделей ещё не пришёл: поле работает; не пришёл совсем — причина видна", () => {
    const { rerender } = render(composer({ modelChoice: noModels }));
    expect(field().disabled).toBe(false);
    rerender(composer({ modelChoice: { ...noModels, error: "Список не пришёл" } }));
    expect(screen.getByText("Список не пришёл")).toBeTruthy();
    expect(field().disabled).toBe(false);
  });

  it("текущей модели нет в списке: показана она, а не первая чужая", () => {
    render(composer({ modelChoice: { ...noModels, providers: [{ id: "one", name: "Первый", models: [{ id: "b", name: "Бета" }] }], current: { providerId: "one", modelId: "gamma" } } }));
    expect(screen.getAllByRole("button", { name: /gamma/ }).length).toBeGreaterThan(0);
  });

  it("модель ещё не выбрана: поле просит выбрать, а не показывает первую", () => {
    const providers = [{ id: "one", name: "Первый", models: [{ id: "b", name: "Бета" }] }];
    const { rerender } = render(composer({ modelChoice: { ...noModels, providers, current: { providerId: "", modelId: "" } } }));
    expect(screen.getAllByRole("button", { name: /Выберите модель/ }).length).toBeGreaterThan(0);
    rerender(composer({ modelChoice: { ...noModels, providers, current: { providerId: "one", modelId: "b" } } }));
    expect(screen.queryByRole("button", { name: /Выберите модель/ })).toBeNull();
    expect(screen.getAllByRole("button", { name: /Бета/ }).length).toBeGreaterThan(0);
  });

  it.each([5, 7])("уровней рассуждений %i: виден текущий, выбрать можно любой", (count) => {
    const onReasoningChange = vi.fn();
    const reasoningLevels = Array.from({ length: count }, (_, at) => ({ id: `l${at + 1}`, name: `Ступень ${at + 1}` }));
    const providers = [{ id: "one", name: "Первый", models: [{ id: "a", name: "Альфа" }] }];
    render(composer({ modelChoice: { ...noModels, providers, reasoningLevels, reasoning: "l2", onReasoningChange } }));
    fireEvent.click(screen.getAllByRole("button", { name: /Ступень 2/ })[0]!);
    for (const { name } of reasoningLevels) expect(screen.getAllByText(name).length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByText(`Ступень ${count}`)[0]!);
    expect(onReasoningChange).toHaveBeenCalledWith(`l${count}`);
  });

  it("поле говорит сразу о нескольких бедах: видна каждая", () => {
    render(composer({ attachments: attachments([], { notice: "Файл велик" }), modelChoice: { ...noModels, error: "Список не пришёл" }, pendingSend: { onCancel: vi.fn() } }));
    for (const text of ["Файл велик", "Список не пришёл"]) expect(screen.getByText(text)).toBeTruthy();
  });

  it("выбор модели сообщает сервис и модель", () => {
    const onChange = vi.fn();
    const modelChoice: ModelChoiceView = {
      providers: [
        { id: "one", name: "Первый", models: [{ id: "a", name: "Альфа" }] },
        { id: "two", name: "Второй", models: [{ id: "a", name: "Бета" }] },
      ],
      current: { providerId: "one", modelId: "a" },
      onChange,
      reasoningLevels: [],
      reasoning: "",
      onReasoningChange: vi.fn(),
    };
    render(composer({ modelChoice }));
    fireEvent.click(screen.getAllByRole("button", { name: /Альфа/ })[0]!);
    fireEvent.click(screen.getAllByText(/Бета/)[0]!);
    expect(onChange).toHaveBeenCalledWith({ providerId: "two", modelId: "a" });
  });
});
