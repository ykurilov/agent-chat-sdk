import type { LanguageModelV4CallOptions } from "@ai-sdk/provider";
import { jsonSchema, tool } from "ai";
import type { ToolSet } from "ai";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { buildModelRequest } from "../../../src/agent-run/build-model-request";
import type { AgentChatMessage } from "../../../src/conversation/types";
import type { ChatService } from "../../../src/chat-service";
import { askInNewChat as askHelperChat, callsHelper, helperCalls, helperChatModel, helperPart, helperService, lastAnswer, researchHelper } from "../support/helper-fixtures";
import { mockCatalog, mockEnv, mockModelId, readAll } from "../support/mock-model";
import { askInNewChat, callTool, noticeService, scriptedModel } from "../support/notice-chat";

const titled = z.object({ folder: z.string().meta({ title: "Папка" }), limit: z.number().meta({ title: "Сколько" }), dry_run: z.boolean().describe("Do not delete anything") });
const args = { folder: "Старое", limit: 3, dry_run: false };
const clean = (extra: object = {}) => tool({ description: "Очистить", inputSchema: titled, needsApproval: true, execute: async () => "ок", ...extra });

type CallPart = { type: string; state: string; toolMetadata?: Record<string, unknown>; approval?: { id: string } };
async function callPart(service: ChatService, chatId: string): Promise<CallPart> {
  const { messages } = (await service.getHistory("anna", chatId))!;
  return messages.flatMap((message) => message.parts as CallPart[]).find((part) => part.type === "tool-clean")!;
}

async function asked(clean: ToolSet[string], input: object = args) {
  const model = scriptedModel([callTool("clean", "c1", input)]);
  const { service } = noticeService(model, { agent: { tools: { clean } } });
  const chat = await askInNewChat(service);
  return { model, service, chat, part: await callPart(service, chat.id) };
}

describe("названия полей в просьбе разрешения", () => {
  it("берутся из title свойств схемы; description модели человеку не показывается", async () => {
    const { part } = await asked(clean());
    expect(part.state).toBe("approval-requested");
    expect(part.toolMetadata).toEqual({ fieldLabels: { folder: "Папка", limit: "Сколько" } });
  });

  it("явные metadata.fieldLabels важнее title, остальные пометки инструмента целы", async () => {
    const { part } = await asked(clean({ metadata: { externalContent: true, fieldLabels: { folder: " Откуда удалить ", dry_run: "Проба", limit: "" } } }));
    expect(part.toolMetadata).toEqual({ externalContent: true, fieldLabels: { folder: "Откуда удалить", limit: "Сколько", dry_run: "Проба" } });
  });

  it("одинаковые подписи и подпись, совпавшая с ключом другого поля, — с ключом в скобках", async () => {
    const inputSchema = z.object({ date_from: z.string().meta({ title: "Дата" }), date_to: z.string().meta({ title: "дата" }), note: z.string().meta({ title: "to" }), to: z.string(), city: z.string().meta({ title: "Город" }) });
    const { part } = await asked(clean({ inputSchema }), { date_from: "1", date_to: "2", note: "3", to: "4", city: "5" });
    expect(part.toolMetadata).toEqual({ fieldLabels: { date_from: "Дата (date_from)", date_to: "дата (date_to)", note: "to (note)", city: "Город" } });
  });

  it("названий нет — в вызове ничего не добавлено", async () => {
    const { part } = await asked(clean({ inputSchema: z.object({ folder: z.string() }) }));
    expect(part).not.toHaveProperty("toolMetadata");
  });

  it("схема, которая строится не сразу, и needsApproval-функция — так же", async () => {
    const lazy = jsonSchema<object>(async () => ({ type: "object", properties: { folder: { type: "string", title: "Папка" } } }));
    const { part } = await asked(clean({ inputSchema: lazy, needsApproval: () => true }));
    expect(part.toolMetadata).toEqual({ fieldLabels: { folder: "Папка" } });
  });

  it("после решения названия остаются в истории", async () => {
    const { service, chat, part } = await asked(clean());
    await service.answerApproval("anna", chat.id, part.approval!.id, "allow");
    const stream = await service.subscribe("anna", chat.id);
    if (stream) await readAll(stream);
    const done = await callPart(service, chat.id);
    expect(done.state).toBe("output-available");
    expect(done.toolMetadata).toEqual({ fieldLabels: { folder: "Папка", limit: "Сколько" } });
  });

  it("у помощника названия приходят в pendingApproval", async () => {
    const model = helperChatModel({
      stream: [callsHelper("h1", "cleaner", "убери")],
      generate: [helperCalls({ id: "r1", toolName: "clean", input: args })],
    });
    const { service } = helperService({ model, helpers: { cleaner: researchHelper({ tools: { clean: clean() } }) } });
    const { chat } = await askHelperChat(service);
    const part = helperPart((await lastAnswer(service, chat.id)).parts, "cleaner")!;
    expect(part.output!.pendingApproval).toMatchObject({ toolName: "clean", input: args, fieldLabels: { folder: "Папка", limit: "Сколько" } });
  });

  it("модели явные названия не уходят: запросы до и после решения те же", async () => {
    const requestsWith = async (extra: object) => {
      const { model, service, chat, part } = await asked(clean(extra));
      await service.answerApproval("anna", chat.id, part.approval!.id, "allow");
      const stream = await service.subscribe("anna", chat.id);
      if (stream) await readAll(stream);
      return model.doStreamCalls.map(({ tools, prompt }: LanguageModelV4CallOptions) => JSON.stringify({ tools, prompt }).replaceAll(part.approval!.id, "ID"));
    };
    const plain = await requestsWith({});
    const labelled = await requestsWith({ metadata: { fieldLabels: { dry_run: "ПОДПИСЬ" } } });
    expect(plain).toHaveLength(2);
    expect(labelled).toEqual(plain);
    expect(labelled.join()).not.toContain("ПОДПИСЬ");
  });

  it.each([
    ["выключен", { switchableTools: new Set(["helper_cleaner"]) }],
    ["убран из приложения", {}],
  ])("помощник %s: названия полей его прошлой просьбы модели не уходят, действие и вход — как раньше", async (_case, extra) => {
    const pendingApproval = { approvalId: "a1", toolName: "clean", title: "Очистить", input: { folder: "Старое" } };
    const requestWith = async (asked: object) => {
      const output = { status: "awaiting_approval", steps: [], text: "", pendingApproval: asked };
      const history = [
        { id: "u1", role: "user", parts: [{ type: "text", text: "убери" }] },
        { id: "a1", role: "assistant", parts: [{ type: "tool-helper_cleaner", toolCallId: "h1", state: "output-available", input: { task: "убери" }, output }] },
        { id: "u2", role: "user", parts: [{ type: "text", text: "дальше" }] },
      ] as unknown as AgentChatMessage[];
      const request = await buildModelRequest({ chatId: "c", instructions: "Помощник", history, catalog: mockCatalog({ mock: scriptedModel() }), modelId: mockModelId, providerId: "mock", env: mockEnv, ...extra });
      return JSON.stringify(request.messages);
    };
    const labelled = await requestWith({ ...pendingApproval, fieldLabels: { folder: "ПОДПИСЬ" } });
    expect(labelled).toBe(await requestWith(pendingApproval));
    expect(labelled).toContain("Старое");
  });
});
