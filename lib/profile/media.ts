"use client";

import { authFetch } from "@/lib/auth/client";

export type MediaKind = "avatar" | "banner";

const SIZES: Record<MediaKind, { width: number; height: number }> = {
  avatar: { width: 512, height: 512 },
  banner: { width: 1600, height: 480 },
};

/** Больше этого исходник не берём: браузер телефона может не выдержать декодирование */
export const MAX_SOURCE_BYTES = 10 * 1024 * 1024;

export class MediaError extends Error {}

/**
 * Картинка перед загрузкой: обрезка по центру под нужные пропорции и сжатие в WebP.
 * Хранилище принимает до 2 МБ; аватар 512×512 и баннер 1600×480 в WebP выходят в десятки-сотни килобайт.
 */
export async function prepareImage(file: File, kind: MediaKind): Promise<Blob> {
  if (!file.type.startsWith("image/")) throw new MediaError("Это не картинка: выбери PNG, JPEG или WebP.");
  if (file.size > MAX_SOURCE_BYTES) throw new MediaError("Картинка больше 10 МБ: выбери файл поменьше.");

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new MediaError("Не получилось открыть картинку. Попробуй другой файл.");
  }

  const { width, height } = SIZES[kind];
  const scale = Math.max(width / bitmap.width, height / bitmap.height);
  const sw = width / scale;
  const sh = height / scale;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new MediaError("Браузер не дал нарисовать картинку.");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, (bitmap.width - sw) / 2, (bitmap.height - sh) / 2, sw, sh, 0, 0, width, height);
  bitmap.close();

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", 0.86));
  if (!blob) throw new MediaError("Не получилось сжать картинку.");
  return blob;
}

/** Загружает картинку на сервер и возвращает публичную ссылку. */
export async function uploadImage(_uid: string, kind: MediaKind, blob: Blob): Promise<string> {
  const form = new FormData();
  form.append("kind", kind);
  form.append("file", blob, `${kind}.webp`);
  let res: Response;
  try {
    res = await authFetch("/api/profile/media", { method: "POST", body: form });
  } catch {
    throw new MediaError("Нет связи с сервером. Проверь интернет.");
  }
  const body = (await res.json().catch(() => null)) as { url?: string; error?: string } | null;
  if (!res.ok || !body?.url) {
    throw new MediaError(body?.error ?? `Хранилище не приняло картинку (код ${res.status}).`);
  }
  return body.url;
}
