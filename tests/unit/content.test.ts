import { describe, expect, it } from "vitest";
import { loadCourse } from "@/lib/content/load";
import { questSchema, stageSchema } from "@/lib/content/schema";

describe("курс из content/quests", () => {
  const course = loadCourse();

  // Квесты 05–15: каждый открывается после предыдущего
  const LATER = [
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

  it("все 16 квестов идут по цепочке unlockAfter: «Калькулятор» открывается сразу после «Циклов»", () => {
    expect(course.map((q) => q.id)).toEqual(["basics", "loops_prep", "calc", "arrays_prep", "oop_prep", ...LATER]);
    expect(course.map((q) => q.unlockAfter)).toEqual([
      null,
      "basics",
      "loops_prep",
      "calc",
      "arrays_prep",
      "oop_prep",
      ...LATER.slice(0, -1),
    ]);
  });

  it("117 этапов; у каждого есть теория, стартовый код, решение и тесты", () => {
    const stages = course.flatMap((q) => q.stages);
    expect(stages).toHaveLength(117);
    for (const s of stages) {
      expect(s.theory.length, s.id).toBeGreaterThan(20);
      expect(s.starter, s.id).toContain("class");
      expect(s.solution, s.id).toContain("class");
      expect(s.tests.length, s.id).toBeGreaterThan(0);
    }
  });

  it("по шаблону курса: три подсказки, три вопроса защиты и точный вывод в теории", () => {
    for (const s of course.flatMap((q) => q.stages)) {
      expect(s.hints, s.id).toHaveLength(3);
      expect(s.exam, s.id).toHaveLength(3);
      expect(s.theory, s.id).toContain("### Что должна вывести программа");
    }
  });

  it("в курсе не осталось упоминаний КТ и билетов", () => {
    for (const q of course) {
      for (const s of q.stages) {
        const text = [s.title, s.theory, s.pitfalls, ...s.hints, JSON.stringify(s.quiz), JSON.stringify(s.exam)].join(
          " ",
        );
        // «КТ» отдельным словом: в тексте может встретиться, например, «КТО»
        expect(text, `${q.id}/${s.id}`).not.toMatch(/(^|[^А-Яа-яЁё])КТ([^А-Яа-яЁё]|$)|контрольн|билет/i);
      }
    }
  });

  it("этапы со Scanner подсказывают пример ввода", () => {
    for (const s of course.flatMap((q) => q.stages)) {
      if (s.solution.includes("new Scanner(System.in)")) expect(s.sampleInput, s.id).toBeTruthy();
    }
  });
});

describe("схема контента", () => {
  const stage = {
    id: "demo",
    badge: "ЭТАП",
    title: "Демо",
    hints: ["подсказка"],
    quiz: { question: "?", options: ["а", "б"], correct: 1, hint: "почему" },
    exam: [{ q: "?", options: ["а", "б"], correct: 0, explain: "потому", advice: "повтори" }],
    tests: [{ name: "вывод", stdout: "1\n" }],
  };

  it("io-тест по умолчанию: пустой ввод и построчное сравнение", () => {
    const parsed = stageSchema.parse(stage);
    expect(parsed.tests[0]).toEqual({ kind: "io", name: "вывод", stdin: "", stdout: "1\n", match: "lines" });
  });

  it("ловит правильный ответ вне списка вариантов", () => {
    expect(stageSchema.safeParse({ ...stage, quiz: { ...stage.quiz, correct: 2 } }).success).toBe(false);
  });

  it("ловит id с пробелами и имя файла не по правилам Java", () => {
    expect(stageSchema.safeParse({ ...stage, id: "Мой этап" }).success).toBe(false);
    const quest = { id: "arrays", num: "03", title: "Массивы", subtitle: "…", order: 5, unlockAfter: "calc" };
    const rank = { title: "Ранг", icon: "star", color: "#ffffff" };
    expect(questSchema.safeParse({ ...quest, rank, fileName: "Arrays.java" }).success).toBe(true);
    expect(questSchema.safeParse({ ...quest, rank, fileName: "arrays.java" }).success).toBe(false);
  });
});
