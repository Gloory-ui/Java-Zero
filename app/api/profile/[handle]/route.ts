import { HANDLE_RE } from "@/lib/account/handle";
import { isDatabaseEnabled, query } from "@/lib/db/pool";
import type { PublicProfile } from "@/lib/db/types";

const noStore = { "Cache-Control": "no-store" };

/** Публичный профиль студента по нику (null, если не найден). */
export async function GET(_request: Request, { params }: { params: Promise<{ handle: string }> }) {
  const { handle } = await params;
  if (!HANDLE_RE.test(handle)) {
    return Response.json({ error: "Некорректный ник." }, { status: 400, headers: noStore });
  }
  if (!isDatabaseEnabled()) {
    return Response.json({ error: "База данных не настроена." }, { status: 503, headers: noStore });
  }
  try {
    const { rows } = await query<{ profile: PublicProfile | null }>("select public.get_public_profile($1) as profile", [
      handle,
    ]);
    return Response.json(rows[0]?.profile ?? null, { headers: noStore });
  } catch {
    return Response.json({ error: "Не удалось загрузить профиль." }, { status: 503, headers: noStore });
  }
}
