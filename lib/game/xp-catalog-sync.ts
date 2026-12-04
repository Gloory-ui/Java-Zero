import { getCourse } from "@/lib/content/load";
import { toOutline } from "@/lib/content/outline";
import { isDatabaseEnabled, withTransaction } from "@/lib/db/pool";
import { buildXpCatalog } from "./xp-catalog";

/**
 * Каталог честного опыта в базе — по курсу этой сборки. Новые этапы и достижения сразу идут в лидерборд,
 * без ручного SQL. Строки удалённых этапов не стираются: опыт, заработанный на них раньше, остаётся честным
 */
export async function syncXpCatalog(): Promise<number> {
  if (!isDatabaseEnabled()) return 0;
  const rows = buildXpCatalog(toOutline(getCourse()));
  if (rows.length === 0) return 0;

  const kinds = rows.map((r) => r.kind);
  const ids = rows.map((r) => r.id);
  const xps = rows.map((r) => r.xp);

  await withTransaction(async (client) => {
    await client.query(
      `insert into public.xp_catalog (kind, id, xp, synced_at)
       select kind, id, xp, now()
       from unnest($1::text[], $2::text[], $3::integer[]) as t(kind, id, xp)
       on conflict (kind, id) do update set xp = excluded.xp, synced_at = now()`,
      [kinds, ids, xps],
    );
  });

  return rows.length;
}
