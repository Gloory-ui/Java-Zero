import { describe, expect, it } from "vitest";
import { loadCourse, stageBadge } from "@/lib/content/load";
import { toOutline } from "@/lib/content/outline";
import { achievementCatalog } from "@/lib/game/achievements";
import { isQuestUnlocked, isStageUnlocked, nextStage, skippedNewStages } from "@/lib/progress/selectors";
import type { StageProgress } from "@/lib/progress/types";

const course = toOutline(loadCourse());
const quest = (id: string) => course.find((q) => q.id === id) ?? course[0];
const passed = (...keys: string[]) => ({
  stages: Object.fromEntries(keys.map((k): [string, StageProgress] => [k, { attempts: [], passedAt: 1 }])),
});

/** Студент старого курса: закрыл «Фундамент» из двух этапов и сдал половину циклов */
const veteran = passed(
  "basics/memory-boxes",
  "basics/remainder",
  "loops_prep/for-anatomy",
  "loops_prep/break-continue",
  "loops_prep/accumulators",
);

describe("номер этапа", () => {
  it("подставляет номер и общее число этапов с ведущим нулём", () => {
    expect(stageBadge("ЭТАП {n} / {total}", 0, 8)).toBe("ЭТАП 01 / 08");
    expect(stageBadge("ЗАДАНИЕ {n} / {total}", 5, 10)).toBe("ЗАДАНИЕ 06 / 10");
  });

  it("номера идут подряд в каждом квесте", () => {
    expect(quest("basics").stages.map((s) => s.badge)).toEqual(
      Array.from({ length: 8 }, (_, i) => `ЭТАП 0${i + 1} / 08`),
    );
  });
});

describe("порядок курса", () => {
  it("117 этапов, «Фундамент» начинается с первой программы", () => {
    expect(course.flatMap((q) => q.stages)).toHaveLength(117);
    expect(quest("basics").stages[0].id).toBe("program-structure");
  });

  it("новичок начинает с первого этапа, остальные квесты закрыты", () => {
    const fresh = passed();
    expect(nextStage(fresh, course)).toEqual({ questId: "basics", stageId: "program-structure" });
    expect(isQuestUnlocked(fresh, course, quest("loops_prep"))).toBe(false);
    expect(isStageUnlocked(fresh, course, quest("basics"), 1)).toBe(false);
  });
});

describe("старый прогресс после перестройки курса", () => {
  it("квест со сданными этапами остаётся открытым, хотя в «Фундаменте» появились новые этапы", () => {
    expect(isQuestUnlocked(veteran, course, quest("loops_prep"))).toBe(true);
    expect(isStageUnlocked(veteran, course, quest("loops_prep"), 3)).toBe(true);
    expect(isQuestUnlocked(veteran, course, quest("calc"))).toBe(false);
  });

  it("новые этапы сразу после сданных открыты", () => {
    const basics = quest("basics");
    const open = basics.stages.map((_, i) => isStageUnlocked(veteran, course, basics, i));
    // program-structure, memory-boxes, arithmetic, remainder, strings открыты; дальше — по порядку
    expect(open).toEqual([true, true, true, true, true, false, false, false]);
  });

  it("«Продолжить» ведёт туда, где студент остановился, а не к новым этапам в начале", () => {
    expect(nextStage(veteran, course)).toEqual({ questId: "loops_prep", stageId: "nested-loops" });
  });

  it("если впереди всё закрыто, «Продолжить» ведёт к первому несданному этапу", () => {
    const allOld = passed("basics/memory-boxes", "basics/remainder");
    expect(nextStage(allOld, course)).toEqual({ questId: "basics", stageId: "strings" });

    const endOfCourse = passed(...course.flatMap((q) => q.stages.map((s) => `${q.id}/${s.id}`)).slice(-1));
    expect(nextStage(endOfCourse, course)).toEqual({ questId: "basics", stageId: "program-structure" });
  });
});

describe("пометка «новый»", () => {
  it("новичок проходит этапы по порядку, и пометок у него нет", () => {
    expect(skippedNewStages(passed(), course)).toEqual([]);
    expect(skippedNewStages(passed("basics/program-structure", "basics/memory-boxes"), course)).toEqual([]);
  });

  it("у студента старого курса отмечены новые этапы позади него, этапы впереди — нет", () => {
    expect(skippedNewStages(veteran, course)).toEqual([
      "basics/program-structure",
      "basics/arithmetic",
      "basics/strings",
      "basics/input",
      "basics/conditions",
      "basics/logic",
    ]);
  });
});

/** Общий курс «Java с нуля» по порядку */
const MAIN = [
  "basics",
  "loops_prep",
  "calc",
  "arrays_prep",
  "oop_prep",
  "inheritance",
  "interfaces",
  "strings",
  "exceptions",
  "collections",
  "generics",
  "streams",
  "files",
  "algorithms",
  "threads",
  "project",
];

describe("цепочка квестов курса", () => {
  const stagesOf = (...ids: string[]) =>
    course.filter((q) => ids.includes(q.id)).flatMap((q) => q.stages.map((s) => `${q.id}/${s.id}`));
  const loopsDone = passed(...stagesOf("basics", "loops_prep"));

  it("все 16 квестов идут по единому пути", () => {
    expect(course.map((q) => q.id)).toEqual(MAIN);
  });

  it("«Калькулятор» открывается после «Циклов», «Массивы» — после «Калькулятора», «Классы» — после «Массивов»", () => {
    expect(isQuestUnlocked(loopsDone, course, quest("calc"))).toBe(true);
    expect(isQuestUnlocked(loopsDone, course, quest("arrays_prep"))).toBe(false);
    expect(nextStage(loopsDone, course)).toEqual({ questId: "calc", stageId: "splash" });

    const calcDone = passed(...stagesOf("basics", "loops_prep", "calc"));
    expect(isQuestUnlocked(calcDone, course, quest("arrays_prep"))).toBe(true);
    expect(isQuestUnlocked(calcDone, course, quest("oop_prep"))).toBe(false);

    const arraysDone = passed(...stagesOf("basics", "loops_prep", "calc", "arrays_prep"));
    expect(isQuestUnlocked(arraysDone, course, quest("oop_prep"))).toBe(true);
    expect(isQuestUnlocked(arraysDone, course, quest("inheritance"))).toBe(false);

    const oopDone = passed(...stagesOf("basics", "loops_prep", "calc", "arrays_prep", "oop_prep"));
    expect(isQuestUnlocked(oopDone, course, quest("inheritance"))).toBe(true);
  });

  it("«Выпускник» требует сдать все 117 этапов курса", () => {
    const graduate = achievementCatalog(course).find((a) => a.id === "graduate");
    const total = course.reduce((n, q) => n + q.stages.length, 0);
    expect(graduate?.goal).toBe(total);
  });
});
