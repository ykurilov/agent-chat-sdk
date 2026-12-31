// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { ChatLabelsProvider, englishLabels } from "@ykurilov/agent-chat-react";
import { Words } from "@ykurilov/rassvet";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RassvetAgentMessage } from "../src/agent-message";
import { RassvetAgentText } from "../src/agent-text";
import { RassvetComposer } from "../src/composer";
import { RassvetGeneratedImages } from "../src/media";
import { RassvetAgentNotice } from "../src/notices";
import { RassvetMessageEditor, RassvetUserMessage } from "../src/user-message";
import { RassvetWidget } from "../src/widgets";
import { useRassvetWords } from "../src/words";
import { RassvetToolCallRow, RassvetWorkSteps } from "../src/work";
import { setupBrowserStubs } from "./browser-stubs";

setupBrowserStubs();
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const WithWords = ({ children }: { children: ReactNode }) => <Words words={useRassvetWords()}>{children}</Words>;
const english = (part: ReactNode) =>
  render(
    <ChatLabelsProvider labels={englishLabels}>
      <WithWords>{part}</WithWords>
    </ChatLabelsProvider>,
  ).baseElement;

const branches = { position: 1, count: 2, onNext: vi.fn() };
const field = { value: "Hi", onValueChange: vi.fn(), onSubmit: vi.fn(), busy: false, onStop: vi.fn() };
const requested = { state: "requested", onDecide: vi.fn(), pending: false, failed: false, canAlways: true } as const;
const call = { toolName: "send_email", state: "running", input: { to: "", text: "line\n".repeat(20) }, open: true, onOpenChange: vi.fn() } as const;
const code = "```js\nlet a = 1;\n```";
const table = "| Name | Price |\n| --- | --- |\n| Tea | 5 |";

describe("английский словарь: в деталях «Рассвета» нет русских слов", () => {
  it.each<[string, string[], ReactNode]>([
    ["таблица, код, дела и чужая картинка", ["Table: ", "Code, ", "Copy code", "Not done", "Image from ", "Show"], <RassvetAgentText key="t" streaming={false} markdown={`${table}\n\n${code}\n\n- [x] one\n- [ ] two\n\n![cat](https://example.com/cat.png)`} />],
    ["код пишется", ["Writing"], <RassvetAgentText key="c" streaming markdown={"```js\nlet a"} />],
    ["таблица пишется", ["Building the table"], <RassvetAgentText key="w" streaming markdown={table} />],
    ["варианты ответа", ["Reply versions"], <RassvetAgentMessage key="a" {...({ status: "done", empty: false, notice: null, onCopy: vi.fn(), children: "Hi", branches } as never)} />],
    ["сообщение с файлом и вариантами", ["Message versions", "Download"], <RassvetUserMessage key="m" text="Hi" branches={branches} attachments={{ items: [{ id: "1", name: "bill.pdf", url: "/bill.pdf", kind: "file" }] } as never} />],
    ["правка", ["The reply will be written again"], <RassvetMessageEditor key="e" value="Hi" onValueChange={vi.fn()} onSave={vi.fn()} onCancel={vi.fn()} canSave />],
    ["пустая правка", ["Write at least a word."], <RassvetMessageEditor key="n" value="" onValueChange={vi.fn()} onSave={vi.fn()} onCancel={vi.fn()} canSave />],
    [
      "файлы в поле ввода",
      ["Remove bill.pdf"],
      <RassvetComposer
        key="f"
        value=""
        onValueChange={vi.fn()}
        onSubmit={vi.fn()}
        busy={false}
        onStop={vi.fn()}
        attachments={{
          items: [
            { id: "1", name: "bill.pdf", kind: "file", status: "uploading", progress: 0.4 },
            { id: "2", name: "act.pdf", kind: "file", status: "error", onRetry: vi.fn() },
          ],
          onAddFiles: vi.fn(),
          onRemove: vi.fn(),
          accept: "image/png,.pdf",
        }}
      />,
    ],
    [
      "модель не выбрана",
      ["Choose a model"],
      <RassvetComposer
        key="v"
        value=""
        onValueChange={vi.fn()}
        onSubmit={vi.fn()}
        busy={false}
        onStop={vi.fn()}
        modelChoice={{ providers: [{ id: "one", name: "One", models: [{ id: "a", name: "Alpha" }] }], current: { providerId: "", modelId: "" }, onChange: vi.fn(), reasoningLevels: [], reasoning: "", onReasoningChange: vi.fn() }}
      />,
    ],
    ["просьба разрешить", ["The agent wants to: send_email", "Waiting for your decision", "Allow", "Deny", "Always in this chat", "Empty"], <RassvetToolCallRow key="r" {...call} approval={requested} />],
    ["решать рано", ["The agent is finishing its response"], <RassvetToolCallRow key="te" {...call} approval={{ ...requested, waitingForTurn: true }} />],
    ["решение уходит", ["Sending the decision"], <RassvetToolCallRow key="p" {...call} approval={{ ...requested, pending: true }} />],
    ["решение не дошло", ["didn’t reach the server"], <RassvetToolCallRow key="u" {...call} approval={{ ...requested, failed: true }} />],
    ["разрешено", ["Allowed"], <RassvetToolCallRow key="d" {...call} state="done" output="ok" approval={{ state: "allowed" }} />],
    ["задача готова", ["Task is done"], <RassvetAgentNotice key="g" kind="task_done" title="Report" />],
    ["картинка не создалась", ["The image wasn’t created", "Model refused."], <RassvetGeneratedImages key="if" ordered={1} aspectRatio="1:1" stopped={false} items={[{ state: "failed", key: "1", reason: "Model refused." }]} />],
    ["одна из картинок не создалась", ["The image wasn’t created."], <RassvetGeneratedImages key="im" ordered={2} aspectRatio="1:1" stopped={false} items={[{ state: "failed", key: "1", reason: "" }, { state: "loading", key: "2" }]} />],
    ["рисование остановлено", ["Creation stopped"], <RassvetGeneratedImages key="is" ordered={2} aspectRatio="1:1" stopped items={[]} />],
    ["агент первым", ["The agent wrote first"], <RassvetAgentNotice key="o" kind="conversation_started" title="" />],
    ["ожидание загрузки", ["Will send once the files finish uploading", "Don’t send"], <RassvetComposer key="l" {...field} pendingSend={{ onCancel: vi.fn() }} />],
    ["микрофон подключается", ["Connecting to the microphone"], <RassvetComposer key="mc" {...field} voice={{ state: "connecting", onToggle: vi.fn() }} />],
    ["микрофон слушает", ["Listening."], <RassvetComposer key="ml" {...field} voice={{ state: "listening", onToggle: vi.fn() }} />],
    ["диктовка кончается", ["Finishing dictation"], <RassvetComposer key="ms" {...field} voice={{ state: "stopping", onToggle: vi.fn() }} />],
    ["текст причёсывают", ["Tidying up the text"], <RassvetComposer key="mt" {...field} voice={{ state: "idle", polishing: true, onToggle: vi.fn() }} />],
    ["закрытый вопрос", ["Question closed"], <RassvetWidget key="q" kind="choice" active={false} pending={false} question="Where?" options={["Sea", "Hills"]} onChoose={vi.fn()} />],
    ["сорвавшийся шаг", ["didn’t work"], <RassvetWorkSteps key="s" {...({ state: "done", count: 1, steps: [{ key: "1", phrase: "Searching", failed: true }], open: true, onOpenChange: vi.fn() } as never)} />],
  ])("%s", (_name, expected, part) => {
    const html = english(part).innerHTML;
    for (const words of expected) expect(html).toContain(words);
    expect(html.match(/[а-яё][а-яё ]*/gi) ?? []).toEqual([]);
  });
});
