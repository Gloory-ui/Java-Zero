import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin/server";
import { getCourse } from "@/lib/content/load";
import { forgetOverrides, type OverrideRow, QUEST_FIELDS, STAGE_FIELDS } from "@/lib/content/overrides";
import { isDatabaseEnabled, query } from "@/lib/db/pool";

// Тексты курса отдаются только админу. Маршруты в Next 16 не кэшируются по умолчанию, каждый запрос проходит requireAdmin
const noStore = { "Cache-Control": "no-store" };

/** Тексты курса из файлов (то, что правится) и текущие правки */
export async function GET(request: Request) {
  const admin = await requireAdmin(request);
  if (admin instanceof Response) return admin;
  if (!isDatabaseEnabled())
    return Response.json({ error: "База данных не настроена." }, { status: 503, headers: noStore });

  let rows: (OverrideRow & { updated_at: string })[];
  try {
    const result = await query<OverrideRow & { updated_at: string }>(
      "select quest_id, stage_id, field, value, updated_at from public.content_overrides",
    );
    rows = result.rows;
  } catch {
    return Response.json({ error: "База недоступна" }, { status: 503, headers: noStore });
  }

  const quests = getCourse().map((q) => ({
    id: q.id,
    num: q.num,
    title: q.title,
    subtitle: q.subtitle,
    stages: q.stages.map((s) => ({
      id: s.id,
      badge: s.badge,
      title: s.title,
      theory: s.theory,
      pitfalls: s.pitfalls,
      hints: s.hints.join("\n"),
      "quiz.question": s.quiz.question,
      "quiz.hint": s.quiz.hint,
    })),
  }));
  return Response.json({ quests, overrides: rows }, { headers: noStore });
}

const saveSchema = z.object({
  quest_id: z.string().regex(/^[a-z0-9_-]{1,40}$/),
  stage_id: z.string().regex(/^([a-z0-9_-]{1,60})?$/),
  field: z.string().min(1).max(40),
  /** null — убрать правку и вернуть текст из файла */
  value: z.string().max(50_000).nullable(),
});

/** Сохранить правку одного поля (или убрать её) и сразу обновить затронутые страницы */
export async function POST(request: Request) {
  const admin = await requireAdmin(request);
  if (admin instanceof Response) return admin;
  if (!isDatabaseEnabled())
    return Response.json({ error: "База данных не настроена." }, { status: 503, headers: noStore });

  const parsed = saveSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Неверный запрос" }, { status: 400, headers: noStore });
  const { quest_id, stage_id, field, value } = parsed.data;

  const quest = getCourse().find((q) => q.id === quest_id);
  const stage = stage_id ? quest?.stages.find((s) => s.id === stage_id) : undefined;
  if (!quest || (stage_id && !stage)) {
    return Response.json({ error: "Нет такого квеста или этапа" }, { status: 404, headers: noStore });
  }
  const allowed: readonly string[] = stage_id ? STAGE_FIELDS : QUEST_FIELDS;
  if (!allowed.includes(field)) {
    return Response.json({ error: "Это поле не правится" }, { status: 400, headers: noStore });
  }

  try {
    if (value === null || !value.trim()) {
      await query("delete from public.content_overrides where quest_id = $1 and stage_id = $2 and field = $3", [
        quest_id,
        stage_id,
        field,
      ]);
    } else {
      await query(
        `insert into public.content_overrides (quest_id, stage_id, field, value, updated_by, updated_at)
         values ($1, $2, $3, $4, $5, now())
         on conflict (quest_id, stage_id, field)
         do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()`,
        [quest_id, stage_id, field, value, admin.userId],
      );
    }
  } catch {
    return Response.json({ error: "Не сохранилось: база недоступна" }, { status: 503, headers: noStore });
  }

  forgetOverrides();
  // Название квеста видно на карте курса и на всех его этапах; текст этапа — только на его странице
  if (stage_id) revalidatePath(`/learn/${quest_id}/${stage_id}`);
  else for (const s of quest.stages) revalidatePath(`/learn/${quest_id}/${s.id}`);
  revalidatePath("/course");
  return Response.json({ ok: true }, { headers: noStore });
}
