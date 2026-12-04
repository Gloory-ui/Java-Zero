import { Pool, type PoolClient, type QueryResult, type QueryResultRow, types } from "pg";

// PostgREST отдавал даты строками YYYY-MM-DD, метки времени — ISO-строками, а bigint/numeric — числами.
// Настраиваем парсеры pg так же, чтобы типы lib/db/types.ts совпадали и на сервере, и в JSON-ответах API.
types.setTypeParser(1082, (val) => val); // date -> "YYYY-MM-DD"
types.setTypeParser(1184, (val) => new Date(val).toISOString()); // timestamptz -> ISO string
types.setTypeParser(1114, (val) => new Date(val).toISOString()); // timestamp -> ISO string
types.setTypeParser(20, (val) => Number(val)); // int8 / bigint -> number
types.setTypeParser(1700, (val) => Number(val)); // numeric -> number

const globalForPg = globalThis as unknown as { __pgPool?: Pool };

/** Настроена ли PostgreSQL на этом сервере. Без DATABASE_URL сайт работает локально (прогресс в браузере). */
export const isDatabaseEnabled = () => Boolean(process.env.DATABASE_URL?.trim());

/**
 * Единый пул подключений к PostgreSQL. В режиме разработки Next.js хранится в globalThis,
 * чтобы не плодить лишние соединения при горячей перезагрузке.
 */
export function getPool(): Pool | null {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) return null;
  if (!globalForPg.__pgPool) {
    globalForPg.__pgPool = new Pool({
      connectionString,
      max: Number(process.env.PG_POOL_MAX ?? 15),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
    });
  }
  return globalForPg.__pgPool;
}

/** Выполнить параметризованный SQL-запрос через пул. */
export async function query<T extends QueryResultRow = QueryResultRow>(
  sql: string,
  params: unknown[] = [],
): Promise<QueryResult<T>> {
  const pool = getPool();
  if (!pool) throw new Error("База данных не настроена (отсутствует DATABASE_URL).");
  return pool.query<T>(sql, params);
}

/** Выполнить блок операций в транзакции. */
export async function withTransaction<R>(fn: (client: PoolClient) => Promise<R>): Promise<R> {
  const pool = getPool();
  if (!pool) throw new Error("База данных не настроена (отсутствует DATABASE_URL).");
  const client = await pool.connect();
  try {
    await client.query("begin");
    const result = await fn(client);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Выполнить операции в транзакции с установленным app.current_user_id, чтобы SQL-функции
 * is_admin(), handle_available() и другие знали текущего пользователя без Supabase Auth/RLS.
 */
export async function withUser<R>(userId: string | null, fn: (client: PoolClient) => Promise<R>): Promise<R> {
  return withTransaction(async (client) => {
    if (userId) {
      await client.query("select set_config('app.current_user_id', $1, true)", [userId]);
    }
    return fn(client);
  });
}
