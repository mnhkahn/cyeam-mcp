import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ARITHMETIC_CATALOG,
  getArithmeticTypes,
  generateArithmetic,
  fetchArithmeticTypes,
  fetchArithmeticExercise,
  parseLayout,
  renderArithmeticPdf,
} from "../src/arithmetic.js";

describe("arithmetic generator", () => {
  it("lists all 34 arithmetic types and filters by grade", () => {
    const all = getArithmeticTypes();
    assert.equal(all.length, 34);
    for (const grade of [1, 2, 3, 4]) {
      const byGrade = getArithmeticTypes(grade);
      assert.ok(byGrade.length > 0, `grade ${grade} should have types`);
      assert.ok(byGrade.every((t) => t.grade === grade));
    }
  });

  it("generates valid questions and answers for every catalog type", () => {
    for (const item of ARITHMETIC_CATALOG) {
      const exercise = generateArithmetic({
        types: [item.id],
        count: 5,
        seed: 42,
        answers: true,
        allowRepeats: true,
      });
      assert.equal(exercise.grade, item.grade);
      assert.equal(exercise.questions.length, 5);
      for (const q of exercise.questions) {
        assert.equal(q.type, item.id);
        assert.ok(q.text.length > 0);
        assert.ok(q.answer && q.answer.length > 0);
      }
    }
  });

  it("is deterministic for the same seed", () => {
    const a = generateArithmetic({ grade: 2, count: 20, seed: 12345, answers: true });
    const b = generateArithmetic({ grade: 2, count: 20, seed: 12345, answers: true });
    assert.deepEqual(a, b);
  });

  it("supports Chinese type names and rejects mismatched grades", () => {
    const res = generateArithmetic({ types: ["表内乘法"], count: 10, seed: 7 });
    assert.equal(res.grade, 2);
    assert.equal(res.questions.length, 10);
    assert.throws(
      () => generateArithmetic({ grade: 1, types: ["multiply"], count: 5 }),
      /belongs to grade 2/
    );
  });

  it("parses layouts accurately", () => {
    assert.deepEqual(parseLayout("4"), {
      layout: "4",
      columns: 4,
      workspace: false,
      rowsPerPage: 20,
      questionsPerPage: 80,
    });
    assert.deepEqual(parseLayout("3-work"), {
      layout: "3-work",
      columns: 3,
      workspace: true,
      rowsPerPage: 10,
      questionsPerPage: 30,
    });
  });

  it("renders a valid multi-page A4 PDF with optional answer sheet", async () => {
    const exercise = generateArithmetic({
      grade: 4,
      count: 90,
      seed: 2026,
      answers: true,
      allowRepeats: true,
    });
    const pdf = await renderArithmeticPdf(exercise, {
      layout: "4",
      includeAnswerSheet: true,
    });
    assert.ok(Buffer.isBuffer(pdf));
    assert.ok(pdf.length > 1000, "PDF should have non-trivial size");
    assert.equal(pdf.subarray(0, 5).toString("ascii"), "%PDF-");
  });

  it("uses remote cyeam_web API when available and falls back locally on network error", async () => {
    const mockTypes = [{ id: "g5-decimal", name: "五年级小数加法", grade: 5, example: "1.2＋3.4" }];
    const mockExercise = {
      grade: 5,
      seed: 99,
      questions: [{ type: "g5-decimal", text: "1.2＋3.4＝（ ）", answer: "4.6" }],
    };

    const okFetch = (async (input: any) => {
      const url = String(input);
      if (url.includes("/api/arithmetic/types")) {
        return new Response(JSON.stringify(mockTypes), { status: 200 });
      }
      return new Response(JSON.stringify(mockExercise), { status: 200 });
    }) as typeof fetch;

    const remoteTypes = await fetchArithmeticTypes(5, {
      apiBase: "https://example.test",
      fetchImpl: okFetch,
    });
    assert.equal(remoteTypes.source, "remote");
    assert.deepEqual(remoteTypes.data, mockTypes);

    const remoteEx = await fetchArithmeticExercise(
      { grade: 5, types: ["g5-decimal"], count: 1, answers: true },
      { apiBase: "https://example.test", fetchImpl: okFetch }
    );
    assert.equal(remoteEx.source, "remote");
    assert.deepEqual(remoteEx.data, mockExercise);

    const failFetch = (async () => {
      throw new TypeError("fetch failed");
    }) as typeof fetch;

    const fallbackEx = await fetchArithmeticExercise(
      { grade: 2, count: 5, seed: 42 },
      { apiBase: "https://example.test", fetchImpl: failFetch }
    );
    assert.equal(fallbackEx.source, "local");
    assert.equal(fallbackEx.data.questions.length, 5);
  });
});
