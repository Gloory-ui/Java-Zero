import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { isAuthEnabled, userIdFromAuthorization } from "@/lib/auth/jwt";

const MAX_BYTES = 2 * 1024 * 1024;
const MIME_EXT: Record<string, string> = {
  "image/webp": "webp",
  "image/png": "png",
  "image/jpeg": "jpg",
};

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** Загрузка аватара или баннера профиля в S3-совместимое хранилище. */
export async function POST(request: Request) {
  if (!isAuthEnabled()) return json({ error: "Аккаунты на сайте не настроены." }, 503);
  const uid = await userIdFromAuthorization(request.headers.get("authorization"));
  if (!uid) return json({ error: "Нужен вход." }, 401);

  const bucket = process.env.S3_BUCKET?.trim();
  const accessKeyId = process.env.S3_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY?.trim();
  if (!bucket || !accessKeyId || !secretAccessKey) {
    return json({ error: "Хранилище картинок не настроено." }, 503);
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return json({ error: "Ожидались данные формы." }, 400);
  }

  const kind = formData.get("kind");
  if (kind !== "avatar" && kind !== "banner") {
    return json({ error: "Неверный тип картинки." }, 400);
  }

  const file = formData.get("file");
  if (!(file instanceof File)) {
    return json({ error: "Файл картинки не передан." }, 400);
  }
  if (file.size === 0) {
    return json({ error: "Файл пустой." }, 400);
  }
  if (file.size > MAX_BYTES) {
    return json({ error: "Картинка больше 2 МБ." }, 400);
  }
  const ext = MIME_EXT[file.type];
  if (!ext) {
    return json({ error: "Поддерживаются только WebP, PNG и JPEG." }, 400);
  }

  const endpoint = (process.env.S3_ENDPOINT?.trim() || "https://storage.yandexcloud.net").replace(/\/$/, "");
  const region = process.env.S3_REGION?.trim() || "ru-central1";
  const publicBase = (process.env.S3_PUBLIC_URL?.trim() || `${endpoint}/${bucket}`).replace(/\/$/, "");
  const key = `${uid}/${kind}.${ext}`;

  const client = new S3Client({
    endpoint,
    region,
    credentials: { accessKeyId, secretAccessKey },
    forcePathStyle: true,
  });

  try {
    const body = new Uint8Array(await file.arrayBuffer());
    await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: body,
        ContentType: file.type,
        CacheControl: "public, max-age=3600",
      }),
    );
    return json({ url: `${publicBase}/${key}?v=${Date.now()}` });
  } catch {
    return json({ error: "Хранилище не приняло картинку." }, 502);
  }
}
