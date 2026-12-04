import { isAuthEnabled } from "@/lib/auth/jwt";

const noStore = { "Cache-Control": "no-store" };

/** Способы входа, доступные на этом сервере. */
export function GET() {
  const enabled = isAuthEnabled();
  const yandexClientId = process.env.YANDEX_CLIENT_ID || process.env.NEXT_PUBLIC_YANDEX_CLIENT_ID;
  const yandex = enabled && Boolean(yandexClientId && process.env.YANDEX_CLIENT_SECRET);
  return Response.json({ enabled, email: enabled, yandex, github: false, google: false }, { headers: noStore });
}
