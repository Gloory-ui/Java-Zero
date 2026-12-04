import { describe, expect, it } from "vitest";
import { buildMessages, systemInstruction, userTurn } from "@/lib/ai/prompt";
import { clientIp, RateLimiter } from "@/lib/ai/rate-limit";
import { mentorRequestSchema } from "@/lib/ai/schema";
import { getYandexAiConfig, parseYandexSseLine, parseYandexSseStream, yandexAiHeaders } from "@/lib/ai/yandex";

const stage = { title: "Оператор остатка", questTitle: "Фундамент Java", task: "Выведи 7 % 2." };

const request = mentorRequestSchema.parse({
  persona: "dushny",
  stageKey: "basics/remainder",
  code: "int a = 7 % 2",
  compileErrors: [{ line: 1, message: 'Syntax error, insert ";"' }],
  failedTests: [{ name: "Выводит остаток", expected: "1", actual: "", status: "ok" }],
  message: "  Что не так?  ",
  history: [{ role: "user", text: "Привет" }],
});

describe("промпт ментора", () => {
  it("характер и правило «не писать решение целиком» в системной инструкции", () => {
    const text = systemInstruction("dushny");
    expect(text).toContain("душный профессор");
    expect(text).toContain("Никогда не пиши готовое решение");
  });

  it("сообщение студента содержит условие, код, настоящие ошибки компилятора и расхождение вывода", () => {
    const text = userTurn(request, stage);
    expect(text).toContain("ЭТАП: Фундамент Java — Оператор остатка");
    expect(text).toContain("Выведи 7 % 2.");
    expect(text).toContain("int a = 7 % 2");
    expect(text).toContain('- строка 1: Syntax error, insert ";"');
    expect(text).toContain("НЕ ПРОЙДЕН ТЕСТ «Выводит остаток»");
    expect(text).toContain("Ожидаемый вывод:\n1");
    expect(text).not.toContain("Статус запуска");
    expect(text.endsWith("ВОПРОС СТУДЕНТА:\nЧто не так?")).toBe(true);
  });

  it("история идёт перед новым вопросом", () => {
    const messages = buildMessages(request, stage);
    expect(messages.map((message) => message.role)).toEqual(["system", "user", "user"]);
    expect(messages[1].content).toBe("Привет");
    expect(messages[2].content).toBe(userTurn(request, stage));
  });

  it("buildMessages собирает system, историю с model -> assistant и финальный вопрос", () => {
    const withModelReply = mentorRequestSchema.parse({
      ...request,
      history: [
        { role: "user", text: "Привет" },
        { role: "model", text: "Здравствуй, проверь точку с запятой." },
      ],
    });
    const messages = buildMessages(withModelReply, stage);
    expect(messages.map((m) => m.role)).toEqual(["system", "user", "assistant", "user"]);
    expect(messages[0].content).toBe(systemInstruction(withModelReply.persona));
    expect(messages[1]).toEqual({ role: "user", content: "Привет" });
    expect(messages[2]).toEqual({ role: "assistant", content: "Здравствуй, проверь точку с запятой." });
    expect(messages[3]).toEqual({ role: "user", content: userTurn(withModelReply, stage) });

    const withoutHistory = buildMessages(mentorRequestSchema.parse({ ...request, history: [] }), stage);
    expect(withoutHistory.map((m) => m.role)).toEqual(["system", "user"]);
  });

  it("схема отсекает чужие ключи этапов и слишком длинный код", () => {
    const base = { stageKey: "basics/remainder", code: "", message: "?" };
    expect(mentorRequestSchema.safeParse(base).success).toBe(true);
    expect(mentorRequestSchema.safeParse({ ...base, stageKey: "../../etc/passwd" }).success).toBe(false);
    expect(mentorRequestSchema.safeParse({ ...base, code: "x".repeat(20_001) }).success).toBe(false);
    expect(mentorRequestSchema.safeParse({ ...base, message: "   " }).success).toBe(false);
  });
});

describe("лимит запросов", () => {
  it("скользящее окно: лишний запрос отклоняется, через окно снова можно", () => {
    let now = 0;
    const limiter = new RateLimiter(2, 1000, () => now);
    expect(limiter.hit("a")).toEqual({ ok: true, remaining: 1 });
    now = 100;
    expect(limiter.hit("a")).toEqual({ ok: true, remaining: 0 });
    now = 500;
    expect(limiter.hit("a")).toEqual({ ok: false, retryAfterMs: 500 });
    expect(limiter.hit("b").ok).toBe(true);
    now = 1001;
    expect(limiter.hit("a").ok).toBe(true);
  });

  it("IP берётся из последнего звена X-Forwarded-For", () => {
    expect(clientIp(new Headers({ "x-forwarded-for": "6.6.6.6, 1.2.3.4" }))).toBe("1.2.3.4");
    expect(clientIp(new Headers())).toBe("unknown");
  });
});

describe("Yandex AI Studio", () => {
  it("собирает URI YandexGPT только при наличии ключа и ID каталога", () => {
    expect(getYandexAiConfig({})).toBeNull();
    expect(getYandexAiConfig({ YANDEX_AI_API_KEY: "key" })).toBeNull();

    expect(
      getYandexAiConfig({
        YANDEX_AI_API_KEY: " secret-key ",
        YANDEX_FOLDER_ID: " b1g-test-folder ",
      }),
    ).toEqual({
      apiKey: "secret-key",
      folderId: "b1g-test-folder",
      model: "gpt://b1g-test-folder/yandexgpt/latest",
    });
  });

  it("передаёт API-ключ по серверной схеме Yandex Cloud", () => {
    expect(yandexAiHeaders({ apiKey: "secret-key", folderId: "b1g-test-folder" })).toEqual({
      "Content-Type": "application/json",
      Authorization: "Api-Key secret-key",
      "OpenAI-Project": "b1g-test-folder",
    });
  });

  it("разбирает фрагмент, завершение и ошибку SSE", () => {
    expect(parseYandexSseLine('data: {"choices":[{"delta":{"content":"Привет"}}]}')).toEqual({
      text: "Привет",
    });
    expect(parseYandexSseLine("data: [DONE]")).toEqual({ done: true });
    expect(() => parseYandexSseLine('data: {"error":{"message":"Нет доступа"}}')).toThrow("Нет доступа");
  });

  it("собирает SSE, даже когда JSON разделён между сетевыми фрагментами", async () => {
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"При'));
        controller.enqueue(encoder.encode('вет"}}]}\n\ndata: {"choices":[{"delta":{"content":"!"}}]}\n\n'));
        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        controller.close();
      },
    });

    const chunks: string[] = [];
    for await (const chunk of parseYandexSseStream(body)) chunks.push(chunk);
    expect(chunks).toEqual(["Привет", "!"]);
  });
});
