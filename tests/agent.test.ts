import { describe, it, expect } from "vitest";
import { applyRules, quoteInText, pickQuestions, lifeStage, visitSheet, type Service, type Profile, type Verdict } from "../src/agent";

const svc = (id: string, over: Partial<Service> = {}, card: Partial<Service["card"]> = {}): Service => ({
  id, name: id, dept: "", stages: [], groups: [], topics: [], cycle: "", ptype: "", contact: "129", url: "", text: "", benefitText: "", apply: "",
  card: { who: "", benefit: "", age_min: null, age_max: null, needs_all: [], needs_any: [], income: null, other: null, apply_at: ["주민센터"], for_whom: "본인", ...card },
  ...over,
});
const prof = (over: Partial<Profile> = {}): Profile => ({
  who: "어머니", age: 78, sex: "여", summary: "", facts: {}, conditions: [], receiving: [], notes: [], ...over,
});

describe("rules", () => {
  it("drops services outside the age range or life stage", () => {
    const r = applyRules(prof(), [
      svc("A", {}, { age_min: 65 }),
      svc("B", {}, { age_max: 39 }),
      svc("C", { stages: ["청년"] }),
      svc("D", { stages: ["노년"] }),
    ]);
    expect(r.kept.map((s) => s.id)).toEqual(["A", "D"]);
  });
  it("keeps child services for a grandparent raising grandchildren", () => {
    const r = applyRules(prof({ facts: { 조손가구: true } }), [svc("K", { stages: ["아동"] })]);
    expect(r.kept).toHaveLength(1);
  });
  it("assumes unmentioned special statuses are absent but keeps unknown income status", () => {
    const r = applyRules(prof(), [svc("V", {}, { needs_all: ["국가유공자·보훈"] }), svc("L", {}, { needs_any: ["차상위", "기초생활수급(종류무관)"] })]);
    expect(r.kept.map((s) => s.id)).toEqual(["L"]);
  });
  it("any benefit type counts as 기초생활수급", () => {
    const r = applyRules(prof({ facts: { 생계급여: true } }), [svc("X", {}, { needs_all: ["기초생활수급(종류무관)"] })]);
    expect(r.kept).toHaveLength(1);
  });
  it("moves services already received out of the list", () => {
    const r = applyRules(prof({ receiving: ["기초연금"] }), [svc("기초연금")]);
    expect(r.receiving).toHaveLength(1);
    expect(r.kept).toHaveLength(0);
  });
});

describe("evidence", () => {
  it("matches quotes ignoring spaces and punctuation", () => {
    expect(quoteInText("만 65세 이상 기초연금 수급자", "지원대상: 만65세 이상, 기초연금 수급자로서")).toBe(true);
    expect(quoteInText("만 60세 이상 차상위", "지원대상: 만65세 이상, 기초연금 수급자로서")).toBe(false);
    expect(quoteInText("65세 이상 기초연금", "만 65세 이상  기초연금 수급자")).toBe(true);
    expect(quoteInText("짧음", "짧음")).toBe(false);
  });
});

describe("questions and sheet", () => {
  const v = (id: string, verdict: Verdict["verdict"], askKey: string | null = null): Verdict => ({
    id, verdict, why: "", quote: "", quoteOk: true, ask: askKey ? askKey + "?" : null, askKey, general: false,
  });
  it("asks the question that settles the most services first", () => {
    const qs = pickQuestions([v("a", "확인 필요", "소득"), v("b", "확인 필요", "소득"), v("c", "확인 필요", "등급"), v("d", "해당")]);
    expect(qs[0].key).toBe("소득");
    expect(qs[0].ids).toEqual(["a", "b"]);
  });
  it("groups yes-verdicts by where to apply", () => {
    const s = [svc("a"), svc("b", {}, { apply_at: ["국민연금공단"] })];
    const sheet = visitSheet(s, [v("a", "해당"), v("b", "해당")]);
    expect(sheet.map((g) => g.place)).toEqual(["주민센터", "국민연금공단"]);
  });
  it("maps age to life stage", () => {
    expect(lifeStage(65)).toBe("노년");
    expect(lifeStage(64)).toBe("중장년");
    expect(lifeStage(null)).toBe(null);
  });
});

import { extractJson } from "../src/gemini";
describe("model output parsing", () => {
  it("takes the first JSON object even with trailing text", () => {
    expect(extractJson('```json\n{"a":"x}y","b":{"c":1}}\n``` {"other":2}')).toEqual({ a: "x}y", b: { c: 1 } });
    expect(extractJson('{"q":"say \\"hi\\" {"}')).toEqual({ q: 'say "hi" {' });
  });
});

import { agePath, alreadyReceiving, statusHits } from "../src/agent";
describe("recall fixes", () => {
  it("an age-only route keeps a service the card would drop", () => {
    const s = svc("F", { text: "지원대상: 65세이상 어르신, 임신부" }, { needs_any: ["임신·출산"] });
    expect(agePath(prof(), s)).toBe(true);
    expect(applyRules(prof(), [s]).kept).toHaveLength(1);
    expect(agePath(prof({ age: 50 }), s)).toBe(false);
  });
  it("receiving 의료급여 does not hide 의료급여 틀니", () => {
    expect(alreadyReceiving(prof({ receiving: ["의료급여"] }), svc("의료급여 틀니·치과임플란트"))).toBe(false);
    expect(alreadyReceiving(prof({ receiving: ["기초연금"] }), svc("기초연금"))).toBe(true);
  });
  it("child benefits count for a grandparent raising a student", () => {
    const r = applyRules(prof({ age: 69, facts: { 조손가구: true, 학생자녀: true } }), [svc("M", { stages: ["아동"] }, { needs_all: ["학생본인"] })]);
    expect(r.kept).toHaveLength(1);
  });
  it("services whose required status is confirmed come first", () => {
    const p = prof({ facts: { 의료급여: true, 장애인: true } });
    const out = statusHits(p, [svc("weak", {}, { needs_any: ["장애인", "차상위", "한부모", "다문화", "암", "치매", "범죄피해"] }), svc("strong", {}, { needs_all: ["의료급여", "장애인"] })]);
    expect(out.map((s) => s.id)).toEqual(["strong", "weak"]);
  });
});
