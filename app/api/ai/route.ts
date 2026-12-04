import { buildMessages, type ChatMessage } from "@/lib/ai/prompt";
import { clientIp, RateLimiter } from "@/lib/ai/rate-limit";
import { mentorRequestSchema } from "@/lib/ai/schema";
import {
  getYandexAiConfig,
  parseYandexSseStream,
  YANDEX_CHAT_COMPLETIONS_URL,
  type YandexAiConfig,
  yandexAiHeaders,
} from "@/lib/ai/yandex";
import { userIdFromAuthorization } from "@/lib/auth/jwt";
import { findStage } from "@/lib/content/load";

const WINDOW_MS = 15 * 60 * 1000;
// Гость — по IP; авторизованный пользователь — по id из JWT и с более высоким лимитом
const guestLimiter = new RateLimiter(20, WINDOW_MS);
const userLimiter = new RateLimiter(40, WINDOW_MS);

/** Сколько ждать первый фрагмент от модели */
const FIRST_CHUNK_MS = 20_000;
/** Предел на весь ответ: дольше студент ждать не станет */
const ANSWER_MS = 60_000;

function fail(status: number, error: string, headers?: HeadersInit) {
  return Response.json({ error }, { status, headers: { "Cache-Control": "no-store", ...headers } });
}

type CompletionParams = {
  messages: ChatMessage[];
  temperature: number;
  max_tokens: number;
};

type Opened = {
  first: IteratorResult<string>;
  rest: AsyncGenerator<string>;
  controller: AbortController;
  cleanup: () => void;
};

/**
 * Открывает поток YandexGPT и дожидается первого фрагмента. Отмена запроса клиента
 * немедленно отменяет и платный запрос к модели.
 */
async function openStream(
  params: CompletionParams,
  config: YandexAiConfig,
  clientSignal: AbortSignal,
): Promise<Opened> {
  if (clientSignal.aborted) throw clientSignal.reason ?? new Error("Aborted");

  const controller = new AbortController();
  const abort = () => controller.abort();
  clientSignal.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, FIRST_CHUNK_MS);
  const cleanup = () => {
    clearTimeout(timer);
    clientSignal.removeEventListener("abort", abort);
  };

  try {
    const response = await fetch(YANDEX_CHAT_COMPLETIONS_URL, {
      method: "POST",
      headers: yandexAiHeaders(config),
      body: JSON.stringify({
        model: config.model,
        messages: params.messages,
        stream: true,
        temperature: params.temperature,
        max_tokens: params.max_tokens,
      }),
      signal: controller.signal,
    });

    if (!response.ok || !response.body) {
      const errText = await response.text().catch(() => "");
      throw new Error(`HTTP ${response.status}${errText ? `: ${errText.slice(0, 200)}` : ""}`);
    }

    const rest = parseYandexSseStream(response.body);
    const first = await rest.next();
    if (first.done) throw new Error("YandexGPT вернула пустой поток.");
    clearTimeout(timer);
    return {
      first,
      rest,
      controller,
      cleanup: () => clientSignal.removeEventListener("abort", abort),
    };
  } catch (error) {
    cleanup();
    const reason = controller.signal.aborted
      ? "нет ответа за 20 с"
      : String(error instanceof Error ? error.message : error);
    console.warn(`[ai] YandexGPT: ${reason.slice(0, 200)}`);
    throw error;
  }
}

export async function POST(request: Request) {
  const config = getYandexAiConfig();
  if (!config) return fail(503, "AI-ментор на этом сервере пока не подключён.");

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return fail(400, "Запрос должен быть в формате JSON.");
  }
  const parsed = mentorRequestSchema.safeParse(body);
  if (!parsed.success) return fail(400, "Некорректный запрос к ментору.");
  const req = parsed.data;

  const uid = await userIdFromAuthorization(request.headers.get("authorization"));
  const limit = uid ? userLimiter.hit(`user:${uid}`) : guestLimiter.hit(`ip:${clientIp(request.headers)}`);
  if (!limit.ok) {
    const minutes = Math.ceil(limit.retryAfterMs / 60_000);
    return fail(429, `Слишком много вопросов подряд. Ментор снова ответит через ${minutes} мин.`, {
      "Retry-After": String(Math.ceil(limit.retryAfterMs / 1000)),
    });
  }

  const [questId, stageId] = req.stageKey.split("/");
  const found = findStage(questId, stageId);
  if (!found) return fail(400, "Неизвестный этап.");

  let opened: Opened;
  try {
    opened = await openStream(
      {
        messages: buildMessages(req, {
          title: found.stage.title,
          questTitle: found.quest.title,
          task: found.stage.theory,
        }),
        temperature: req.persona === "chill" ? 0.4 : 0.2,
        max_tokens: 1500,
      },
      config,
      request.signal,
    );
  } catch {
    return fail(503, "Нейросеть сейчас перегружена. Попробуй ещё раз через несколько секунд.");
  }

  const encoder = new TextEncoder();
  const deadline = setTimeout(() => opened.controller.abort(), ANSWER_MS);
  let cancelled = false;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        let step = opened.first;
        while (!step.done) {
          if (cancelled) break;
          const text = step.value;
          if (text) controller.enqueue(encoder.encode(text));
          step = await opened.rest.next();
        }
      } catch (error) {
        if (!request.signal.aborted && !cancelled) {
          // Модель оборвала ответ на середине (перегрузка) или не уложилась в минуту
          console.warn(`[ai] поток оборвался: ${String(error).slice(0, 200)}`);
          controller.enqueue(encoder.encode("\n\n_Ответ оборвался. Спроси ещё раз._"));
        }
      } finally {
        clearTimeout(deadline);
        opened.cleanup();
        await opened.rest.return(undefined).catch(() => {});
        if (!cancelled) {
          try {
            controller.close();
          } catch {
            // Контроллер уже мог быть закрыт при отмене потока клиентом
          }
        }
      }
    },
    cancel() {
      cancelled = true;
      clearTimeout(deadline);
      opened.cleanup();
      opened.controller.abort();
      void opened.rest.return(undefined).catch(() => {});
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Accel-Buffering": "no",
    },
  });
}
