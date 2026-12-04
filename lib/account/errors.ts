/**
 * Понятный текст ошибки синхронизации. База и API могут возвращать ошибки обычными объектами { message, code },
 * а не Error: String(error) давал «[object Object]».
 */
export function describeSyncError(error: unknown): string {
  const { message, code, status } =
    error && typeof error === "object"
      ? (error as { message?: unknown; code?: unknown; status?: unknown })
      : { message: error, code: undefined, status: undefined };
  const text = typeof message === "string" ? message : String(message ?? "неизвестная ошибка");

  if (code === "PGRST205" || code === "42P01") {
    return "в базе ещё нет таблиц прогресса: выполни миграцию из db/schema.sql";
  }
  if (code === "42501") return "нет доступа к таблицам прогресса: проверь, что миграция выполнена целиком";
  if (status === 401 || code === "PGRST301" || /jwt|token|unauthorized/i.test(text)) {
    return "сессия устарела, выйди и войди снова";
  }
  if (status === 503) return text || "синхронизация на сервере временно недоступна";
  if (/failed to fetch|network|load failed/i.test(text)) return "нет связи с сервером";
  if (typeof status === "number" && status >= 500) return text || `ошибка сервера (${status})`;
  return code ? `${text} (код ${String(code)})` : text;
}

/**
 * Ошибки входа, регистрации и кодов из письма — по-русски. Внешние и унаследованные ответы переводятся,
 * а русские тексты нашего сервера проходят как есть.
 */
export function describeAuthError(message: string): string {
  if (/invalid login credentials|invalid_credentials/i.test(message)) return "Неверный ник, почта или пароль.";
  if (/email not confirmed|email_not_confirmed/i.test(message)) return "Почта не подтверждена. Введи код из письма.";
  if (/already registered|already been registered|user already exists|user_already_exists/i.test(message)) {
    return "Эта почта уже зарегистрирована. Войди или восстанови пароль.";
  }
  if (/token has expired|otp.*(expired|invalid)|invalid.*(otp|token)/i.test(message)) {
    return "Код неверный или устарел. Запроси новый.";
  }
  const short = /password should be at least (\d+)/i.exec(message);
  if (short) return `Пароль слишком короткий: нужно не меньше ${short[1]} символов.`;
  if (/weak|pwned|leaked|known to be/i.test(message)) return "Слишком простой пароль. Придумай другой.";
  if (/same password|different from the old/i.test(message)) return "Новый пароль должен отличаться от старого.";
  if (/signups? not allowed|signup is disabled/i.test(message)) return "Регистрация сейчас выключена.";
  if (/rate limit|seconds|too many/i.test(message)) return "Слишком много попыток. Подожди минуту и попробуй снова.";
  if (/error sending|smtp/i.test(message)) {
    return "Не удалось отправить письмо. Попробуй позже или войди другим способом.";
  }
  if (/invalid.*email|email.*invalid|unable to validate email/i.test(message))
    return "Проверь адрес почты: в нём ошибка.";
  if (/failed to fetch|network|load failed/i.test(message)) return "Нет связи с сервером. Проверь интернет.";
  return message;
}

/** Пауза перед следующей попыткой: 15 с, 30 с, 1 мин, 2 мин, дальше каждые 5 минут. */
export function retryDelay(attempt: number): number {
  return Math.min(15_000 * 2 ** attempt, 300_000);
}
