import bcrypt from "bcryptjs";

const SALT_ROUNDS = 10;

/** Хешировать пароль через bcrypt (стоимость 10). */
export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, SALT_ROUNDS);
}

/** Проверить пароль по bcrypt-хешу. */
export function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}
