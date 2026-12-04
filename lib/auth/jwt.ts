import { jwtVerify, SignJWT } from "jose";
import { isDatabaseEnabled } from "@/lib/db/pool";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACCESS_TTL_SEC = 60 * 60;
const REFRESH_TTL_SEC = 30 * 24 * 60 * 60;

export type TokenKind = "access" | "refresh";

export type VerifiedToken = {
  userId: string;
  email: string | null;
};

function getSecret(): Uint8Array | null {
  const secret = process.env.JWT_SECRET?.trim();
  return secret ? new TextEncoder().encode(secret) : null;
}

/** Настроен ли секрет для подписи JWT-токенов. */
export const isJwtEnabled = () => Boolean(process.env.JWT_SECRET?.trim());

/** Включены ли аккаунты на сервере (нужны PostgreSQL и JWT_SECRET). */
export const isAuthEnabled = () => isDatabaseEnabled() && isJwtEnabled();

async function signToken(user: { id: string; email: string | null }, kind: TokenKind, ttlSec: number): Promise<string> {
  const secret = getSecret();
  if (!secret) throw new Error("JWT_SECRET не задан.");
  return new SignJWT({ email: user.email, kind })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setSubject(user.id)
    .setIssuedAt()
    .setExpirationTime(`${ttlSec}s`)
    .sign(secret);
}

async function verifyToken(token: string, expectedKind: TokenKind): Promise<VerifiedToken | null> {
  const secret = getSecret();
  if (!secret || !token) return null;
  try {
    const { payload } = await jwtVerify(token, secret, { algorithms: ["HS256"] });
    if (payload.kind !== expectedKind) return null;
    if (typeof payload.sub !== "string" || !UUID_RE.test(payload.sub)) return null;
    return {
      userId: payload.sub,
      email: typeof payload.email === "string" ? payload.email : null,
    };
  } catch {
    return null;
  }
}

/** Выпустить Access-токен на 1 час. */
export function signAccessToken(user: { id: string; email: string | null }): Promise<string> {
  return signToken(user, "access", ACCESS_TTL_SEC);
}

/** Выпустить Refresh-токен на 30 дней. */
export function signRefreshToken(user: { id: string; email: string | null }): Promise<string> {
  return signToken(user, "refresh", REFRESH_TTL_SEC);
}

/** Выпустить пару Access- и Refresh-токенов для клиента. */
export async function signTokenPair(user: {
  id: string;
  email: string | null;
}): Promise<{ access_token: string; refresh_token: string; expires_in: number }> {
  const [access_token, refresh_token] = await Promise.all([signAccessToken(user), signRefreshToken(user)]);
  return { access_token, refresh_token, expires_in: ACCESS_TTL_SEC };
}

/** Проверить Access-токен. */
export function verifyAccessToken(token: string): Promise<VerifiedToken | null> {
  return verifyToken(token, "access");
}

/** Проверить Refresh-токен. */
export function verifyRefreshToken(token: string): Promise<VerifiedToken | null> {
  return verifyToken(token, "refresh");
}

/** Достать id пользователя из заголовка `Authorization: Bearer <token>`; null, если токена нет или он невалиден. */
export async function userIdFromAuthorization(authorization: string | null): Promise<string | null> {
  const token = authorization?.match(/^Bearer (.+)$/)?.[1]?.trim();
  if (!token) return null;
  const verified = await verifyAccessToken(token);
  return verified?.userId ?? null;
}
