import { isDatabaseEnabled, query } from "@/lib/db/pool";
import type { LeaderRow } from "@/lib/db/types";

const noStore = { "Cache-Control": "no-store" };

/** Таблица лидеров за неделю или всё время. */
export async function GET(request: Request) {
  if (!isDatabaseEnabled()) {
    return Response.json({ error: "База данных не настроена." }, { status: 503, headers: noStore });
  }
  const rawPeriod = new URL(request.url).searchParams.get("period");
  const period = rawPeriod === "week" ? "week" : "all";
  try {
    const { rows } = await query<LeaderRow>("select * from public.leaderboard($1)", [period]);
    return Response.json(rows, { headers: noStore });
  } catch {
    return Response.json({ error: "Не удалось загрузить таблицу лидеров." }, { status: 503, headers: noStore });
  }
}
