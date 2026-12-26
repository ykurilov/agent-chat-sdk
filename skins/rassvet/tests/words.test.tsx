// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { ChatLabelsProvider, englishLabels } from "@ykurilov/agent-chat-react";
import { Words } from "@ykurilov/rassvet";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RassvetAgentMessage } from "../src/agent-message";
import { RassvetAgentText } from "../src/agent-text";
import { RassvetComposer } from "../src/composer";
import { RassvetMessageEditor, RassvetUserMessage } from "../src/user-message";
import { RassvetWidget } from "../src/widgets";
import { useRassvetWords } from "../src/words";
import { RassvetWorkSteps } from "../src/work";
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
    ["закрытый вопрос", ["Question closed"], <RassvetWidget key="q" kind="choice" active={false} pending={false} question="Where?" options={["Sea", "Hills"]} onChoose={vi.fn()} />],
    ["сорвавшийся шаг", ["didn’t work"], <RassvetWorkSteps key="s" {...({ state: "done", count: 1, steps: [{ key: "1", phrase: "Searching", failed: true }], open: true, onOpenChange: vi.fn() } as never)} />],
  ])("%s", (_name, expected, part) => {
    const html = english(part).innerHTML;
    for (const words of expected) expect(html).toContain(words);
    expect(html.match(/[а-яё][а-яё ]*/gi) ?? []).toEqual([]);
  });
});
