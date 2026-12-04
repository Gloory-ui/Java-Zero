import { isDatabaseEnabled, query } from "@/lib/db/pool";
import type { RarityRow } from "@/lib/db/types";

const noStore = { "Cache-Control": "no-store" };

/** Редкость достижений: агрегаты «у скольких студентов есть / всего студентов». */
export async function GET() {
  if (!isDatabaseEnabled()) {
    return Response.json({ error: "База данных не настроена." }, { status: 503, headers: noStore });
  }
  try {
    const { rows } = await query<RarityRow>("select achievement_id, holders, total from public.achievement_rarity()");
    return Response.json(rows, { headers: noStore });
  } catch {
    return Response.json({ error: "Не удалось загрузить редкость достижений." }, { status: 503, headers: noStore });
  }
}
