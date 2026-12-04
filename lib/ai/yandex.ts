export const YANDEX_CHAT_COMPLETIONS_URL = "https://ai.api.cloud.yandex.net/v1/chat/completions";

export type YandexAiConfig = {
  apiKey: string;
  folderId: string;
  model: string;
};

type YandexAiEnv = Partial<Record<"YANDEX_AI_API_KEY" | "YANDEX_FOLDER_ID", string>>;

/** Серверная конфигурация Yandex AI Studio. Ключ и каталог никогда не передаются в браузер. */
export function getYandexAiConfig(
  env: YandexAiEnv = {
    YANDEX_AI_API_KEY: process.env.YANDEX_AI_API_KEY,
    YANDEX_FOLDER_ID: process.env.YANDEX_FOLDER_ID,
  },
): YandexAiConfig | null {
  const apiKey = env.YANDEX_AI_API_KEY?.trim() ?? "";
  const folderId = env.YANDEX_FOLDER_ID?.trim() ?? "";
  if (!apiKey || !folderId) return null;

  return {
    apiKey,
    folderId,
    model: `gpt://${folderId}/yandexgpt/latest`,
  };
}

/** Заголовки из официальной схемы авторизации Yandex Cloud для API-ключа сервисного аккаунта. */
export function yandexAiHeaders(config: Pick<YandexAiConfig, "apiKey" | "folderId">): Record<string, string> {
  return {
    "Content-Type": "application/json",
    Authorization: `Api-Key ${config.apiKey}`,
    "OpenAI-Project": config.folderId,
  };
}

type SseChunk = {
  error?: { message?: string };
  choices?: Array<{ delta?: { content?: string | null } }>;
};

export type YandexSseEvent = { text?: string; done?: boolean };

/** Разбирает одну строку OpenAI-совместимого SSE-потока Yandex AI Studio. */
export function parseYandexSseLine(rawLine: string): YandexSseEvent {
  const line = rawLine.trim();
  if (!line || line.startsWith(":")) return {};
  if (!line.startsWith("data:")) return {};

  const payload = line.slice(5).trim();
  if (!payload) return {};
  if (payload === "[DONE]") return { done: true };

  const parsed = JSON.parse(payload) as SseChunk;
  if (parsed.error) {
    throw new Error(parsed.error.message || "Ошибка потокового ответа Yandex AI Studio.");
  }

  const content = parsed.choices?.[0]?.delta?.content;
  return typeof content === "string" && content.length > 0 ? { text: content } : {};
}

/** Превращает SSE-тело ответа модели в последовательность текстовых фрагментов. */
export async function* parseYandexSseStream(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";

      for (const line of lines) {
        const event = parseYandexSseLine(line);
        if (event.done) return;
        if (event.text) yield event.text;
      }
    }

    buffer += decoder.decode();
    if (buffer.trim()) {
      const event = parseYandexSseLine(buffer);
      if (event.text) yield event.text;
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
