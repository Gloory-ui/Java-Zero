"use client";

import { ButtonLink } from "@/components/ui/button";
import type { QuestOutline } from "@/lib/content/outline";
import { plural, STAGES } from "@/lib/plural";
import { nextStage, skippedNewStages } from "@/lib/progress/selectors";
import { useProgress, useProgressHydrated } from "@/lib/progress/store";
import { EMPTY_PROGRESS } from "@/lib/progress/types";
import { QuestCard } from "./quest-card";

/** Карта курса «Java с нуля»: квесты по порядку и кнопка «Продолжить». */
export function CourseMap({ course }: { course: QuestOutline[] }) {
  const hydrated = useProgressHydrated();
  const stored = useProgress();
  // До загрузки прогресса показываем курс «с нуля», чтобы HTML сервера и клиента совпал
  const progress = hydrated ? stored : EMPTY_PROGRESS;
  const next = nextStage(progress, course);
  // «Новый» — только этапы, добавленные позади студента: для новичка новое всё
  const skipped = new Set(skippedNewStages(progress, course));

  return (
    <div className="flex flex-col gap-8">
      {skipped.size > 0 && (
        <p className="rounded-lg border border-gold/40 bg-gold/10 px-4 py-3 text-sm leading-relaxed">
          В курсе появились новые этапы: {plural(skipped.size, STAGES)} с пометкой «новый» стоят раньше того, что ты уже
          сдал. Они объясняют темы, которые курс раньше пропускал. Пройди их, когда будет время: сданное остаётся
          сданным.
        </p>
      )}
      {next && (
        <div>
          <ButtonLink href={`/learn/${next.questId}/${next.stageId}`} size="lg">
            {Object.keys(progress.stages).length > 0 ? "Продолжить" : "Начать с первого этапа"}
          </ButtonLink>
        </div>
      )}
      <ol className="flex flex-col gap-4">
        {course.map((quest) => {
          const unlockAfter = course.find((q) => q.id === quest.unlockAfter);
          return (
            <QuestCard
              key={quest.id}
              quest={quest}
              course={course}
              progress={progress}
              skipped={skipped}
              lockedHint={unlockAfter && `Откроется после квеста «${unlockAfter.title}».`}
            />
          );
        })}
      </ol>
    </div>
  );
}
