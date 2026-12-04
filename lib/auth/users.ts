import { createHash, timingSafeEqual } from "node:crypto";
import type { PoolClient } from "pg";
import { HANDLE_RE, normalizeHandle } from "@/lib/account/handle";
import { query, withTransaction } from "@/lib/db/pool";
import type { OtpPurpose } from "./email";

export type UserRecord = {
  id: string;
  email: string;
  password_hash: string | null;
  email_verified: boolean;
  otp_code: string | null;
  otp_purpose: OtpPurpose | null;
  otp_expires_at: string | null;
  otp_attempts: number;
  provider: "email" | "yandex";
  display_name: string | null;
  avatar_url: string | null;
  user_name: string | null;
  created_at: string;
  updated_at: string;
};

export type ClientUser = {
  id: string;
  email: string | null;
  name: string | null;
  avatar: string | null;
  createdAt: string | null;
  handle?: string | null;
};

const MAX_OTP_ATTEMPTS = 10;

function hashOtp(code: string): string {
  return createHash("sha256").update(code.trim()).digest("hex");
}

function otpMatches(expectedHash: string, actualCode: string): boolean {
  const actualHash = hashOtp(actualCode);
  const a = Buffer.from(expectedHash, "utf8");
  const b = Buffer.from(actualHash, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

const isUniqueViolation = (error: unknown) =>
  Boolean(error && typeof error === "object" && "code" in error && (error as { code?: unknown }).code === "23505");

/** Найти пользователя по почте (без учёта регистра). */
export async function findUserByEmail(email: string): Promise<UserRecord | null> {
  const clean = email.trim().toLowerCase();
  if (!clean) return null;
  const { rows } = await query<UserRecord>("select * from public.users where lower(email) = $1 limit 1", [clean]);
  return rows[0] ?? null;
}

/** Найти пользователя по UUID. */
export async function findUserById(id: string): Promise<UserRecord | null> {
  const { rows } = await query<UserRecord>("select * from public.users where id = $1 limit 1", [id]);
  return rows[0] ?? null;
}

/** Найти пользователя и его ник по нику из profiles. */
export async function findUserByHandle(handle: string): Promise<{ user: UserRecord; handle: string | null } | null> {
  const clean = normalizeHandle(handle);
  if (!HANDLE_RE.test(clean)) return null;
  const { rows } = await query<UserRecord & { profile_handle: string | null }>(
    `select u.*, p.handle as profile_handle
     from public.profiles p
     join public.users u on u.id = p.id
     where p.handle = $1
     limit 1`,
    [clean],
  );
  const row = rows[0];
  if (!row) return null;
  const { profile_handle, ...user } = row;
  return { user, handle: profile_handle };
}

async function insertProfileForUser(
  client: PoolClient,
  params: {
    userId: string;
    wantedHandle?: string | null;
    displayName?: string | null;
    avatarUrl?: string | null;
    userName?: string | null;
  },
): Promise<string> {
  const wanted = params.wantedHandle ? normalizeHandle(params.wantedHandle) : "";
  const base = (HANDLE_RE.test(wanted) ? wanted : null) ?? params.userName ?? params.displayName ?? null;

  let nick: string;
  if (wanted && HANDLE_RE.test(wanted)) {
    const taken = await client.query("select 1 from public.profiles where handle = $1 limit 1", [wanted]);
    if (taken.rowCount === 0) {
      nick = wanted;
    } else {
      const generated = await client.query<{ handle: string }>("select public.make_handle($1) as handle", [base]);
      nick = generated.rows[0].handle;
    }
  } else {
    const generated = await client.query<{ handle: string }>("select public.make_handle($1) as handle", [base]);
    nick = generated.rows[0].handle;
  }

  const displayName = params.displayName?.trim().slice(0, 80) || nick;
  const avatarUrl =
    params.avatarUrl && /^https:\/\/[^"'()\s<>]+$/.test(params.avatarUrl) ? params.avatarUrl.slice(0, 500) : null;

  for (let tries = 0; tries < 6; tries++) {
    await client.query("savepoint sp_profile_insert");
    try {
      await client.query(
        `insert into public.profiles (id, display_name, avatar_url, handle, is_public)
         values ($1, $2, $3, $4, true)
         on conflict (id) do nothing`,
        [params.userId, displayName, avatarUrl, nick],
      );
      await client.query("release savepoint sp_profile_insert");
      return nick;
    } catch (error) {
      await client.query("rollback to savepoint sp_profile_insert");
      await client.query("release savepoint sp_profile_insert");
      if (!isUniqueViolation(error) || tries === 5) throw error;
      const generated = await client.query<{ handle: string }>("select public.make_handle($1) as handle", [base]);
      nick = generated.rows[0].handle;
    }
  }
  return nick;
}

/** Создать пользователя и профиль в одной транзакции. При гонке за ник подбирает свободный вариант. */
export async function createUserWithProfile(params: {
  email: string;
  passwordHash?: string | null;
  emailVerified?: boolean;
  provider: "email" | "yandex";
  wantedHandle?: string | null;
  displayName?: string | null;
  avatarUrl?: string | null;
  userName?: string | null;
}): Promise<{ user: UserRecord; handle: string }> {
  const email = params.email.trim().toLowerCase();
  const displayName = params.displayName?.trim().slice(0, 80) || null;
  const avatarUrl = params.avatarUrl?.trim().slice(0, 500) || null;
  const userName = params.userName?.trim().slice(0, 80) || null;

  return withTransaction(async (client) => {
    const inserted = await client.query<UserRecord>(
      `insert into public.users (email, password_hash, email_verified, provider, display_name, avatar_url, user_name)
       values ($1, $2, $3, $4, $5, $6, $7)
       returning *`,
      [
        email,
        params.passwordHash ?? null,
        Boolean(params.emailVerified),
        params.provider,
        displayName,
        avatarUrl,
        userName,
      ],
    );
    const user = inserted.rows[0];
    const handle = await insertProfileForUser(client, {
      userId: user.id,
      wantedHandle: params.wantedHandle,
      displayName,
      avatarUrl,
      userName,
    });
    return { user, handle };
  });
}

/** Сохранить одноразовый код подтверждения (в виде SHA-256 хеша) со сроком жизни. */
export async function setOtpForUser(userId: string, code: string, purpose: OtpPurpose, ttlMinutes = 60): Promise<void> {
  await query(
    `update public.users
     set otp_code = $2,
         otp_purpose = $3,
         otp_expires_at = now() + ($4 * interval '1 minute'),
         otp_attempts = 0
     where id = $1`,
    [userId, hashOtp(code), purpose, ttlMinutes],
  );
}

/** Проверить 6-значный код из письма; ограничивает число попыток и подтверждает почту. */
export async function verifyUserOtp(
  email: string,
  code: string,
  purpose: OtpPurpose,
): Promise<{ ok: true; user: UserRecord } | { ok: false; reason: "invalid" | "expired" | "too_many" }> {
  const cleanEmail = email.trim().toLowerCase();
  const cleanCode = code.replace(/\s+/g, "");
  if (!cleanEmail || !cleanCode) return { ok: false, reason: "invalid" };

  return withTransaction(async (client) => {
    const { rows } = await client.query<UserRecord>(
      "select * from public.users where lower(email) = $1 limit 1 for update",
      [cleanEmail],
    );
    const user = rows[0];
    if (!user || !user.otp_code || user.otp_purpose !== purpose || !user.otp_expires_at) {
      return { ok: false, reason: "invalid" };
    }
    if (user.otp_attempts >= MAX_OTP_ATTEMPTS) {
      return { ok: false, reason: "too_many" };
    }
    if (Date.parse(user.otp_expires_at) <= Date.now()) {
      return { ok: false, reason: "expired" };
    }
    if (!otpMatches(user.otp_code, cleanCode)) {
      await client.query("update public.users set otp_attempts = otp_attempts + 1 where id = $1", [user.id]);
      return { ok: false, reason: "invalid" };
    }

    const updated = await client.query<UserRecord>(
      `update public.users
       set email_verified = true,
           otp_code = null,
           otp_purpose = null,
           otp_expires_at = null,
           otp_attempts = 0
       where id = $1
       returning *`,
      [user.id],
    );
    return { ok: true, user: updated.rows[0] };
  });
}

/** Обновить bcrypt-хеш пароля пользователя. */
export async function updateUserPassword(userId: string, passwordHash: string): Promise<void> {
  await query("update public.users set password_hash = $2 where id = $1", [userId, passwordHash]);
}

/**
 * Найти или создать пользователя при входе через Яндекс.
 * Если аккаунт с этой почтой заводили паролем и не подтвердили, сбрасываем неподтверждённый пароль.
 */
export async function upsertYandexUser(profile: {
  email: string;
  fullName: string | null;
  login: string | null;
  avatarUrl: string | null;
}): Promise<UserRecord> {
  const email = profile.email.trim().toLowerCase();
  return withTransaction(async (client) => {
    const existingRes = await client.query<UserRecord>(
      "select * from public.users where lower(email) = $1 limit 1 for update",
      [email],
    );
    let user = existingRes.rows[0];
    if (!user) {
      const inserted = await client.query<UserRecord>(
        `insert into public.users (email, password_hash, email_verified, provider, display_name, avatar_url, user_name)
         values ($1, null, true, 'yandex', $2, $3, $4)
         returning *`,
        [email, profile.fullName, profile.avatarUrl, profile.login],
      );
      user = inserted.rows[0];
      await insertProfileForUser(client, {
        userId: user.id,
        displayName: profile.fullName,
        avatarUrl: profile.avatarUrl,
        userName: profile.login,
      });
      return user;
    }

    if (!user.email_verified) {
      const updated = await client.query<UserRecord>(
        `update public.users
         set email_verified = true,
             password_hash = null,
             otp_code = null,
             otp_purpose = null,
             otp_expires_at = null,
             otp_attempts = 0
         where id = $1
         returning *`,
        [user.id],
      );
      user = updated.rows[0];
    }

    const profileRes = await client.query("select 1 from public.profiles where id = $1", [user.id]);
    if (profileRes.rowCount === 0) {
      await insertProfileForUser(client, {
        userId: user.id,
        displayName: profile.fullName,
        avatarUrl: profile.avatarUrl,
        userName: profile.login,
      });
    }
    return user;
  });
}

/** Данные текущего пользователя для ответа API и синхронизации. */
export async function getClientUser(userId: string): Promise<ClientUser | null> {
  const { rows } = await query<{
    id: string;
    email: string;
    user_name: string | null;
    user_display_name: string | null;
    user_avatar_url: string | null;
    created_at: string;
    handle: string | null;
    display_name: string | null;
    avatar_url: string | null;
  }>(
    `select
       u.id,
       u.email,
       u.user_name,
       u.display_name as user_display_name,
       u.avatar_url as user_avatar_url,
       u.created_at,
       p.handle,
       p.display_name,
       p.avatar_url
     from public.users u
     left join public.profiles p on p.id = u.id
     where u.id = $1
     limit 1`,
    [userId],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    name: row.display_name ?? row.user_display_name ?? row.user_name ?? row.handle ?? null,
    avatar: row.avatar_url ?? row.user_avatar_url ?? null,
    createdAt: row.created_at,
    handle: row.handle,
  };
}
