// The benefit-finding agent: understand the person -> narrow 461 services with rules ->
// screen with the model -> read the full eligibility text -> ask only the questions that matter.

import { askJson } from "./gemini";

export const STATUS = [
  "생계급여", "의료급여", "주거급여", "교육급여", "기초생활수급(종류무관)", "차상위", "기초연금", "장애인", "중증장애인",
  "국가유공자·보훈", "농어업인", "한부모", "조손가구", "다문화", "북한이탈주민", "임신·출산", "영유아자녀", "학생자녀",
  "구직·실업", "근로자", "자영업·소상공인", "독거", "치매", "장기요양등급", "중증·희귀질환", "암", "재난·위기상황",
  "노숙·주거위기", "군인·제대", "범죄피해", "학생본인", "청년본인", "아동본인",
] as const;

// Special statuses people mention when they have them. If the description is silent we assume "no"
// (shown to the user as an assumption they can correct).
const RARE = new Set([
  "국가유공자·보훈", "농어업인", "한부모", "조손가구", "다문화", "북한이탈주민", "임신·출산", "영유아자녀", "학생자녀",
  "구직·실업", "근로자", "자영업·소상공인", "노숙·주거위기", "군인·제대", "범죄피해", "학생본인", "청년본인", "아동본인",
  "재난·위기상황", "장애인", "중증장애인",
]);
// Health conditions are often unmentioned in one sentence, so they stay "unknown" (kept, may become a question).

export interface Card {
  who: string;
  benefit: string;
  age_min: number | null;
  age_max: number | null;
  needs_all: string[];
  needs_any: string[];
  income: string | null;
  other: string | null;
  apply_at: string[];
  for_whom: string;
}

export interface Service {
  id: string;
  name: string;
  dept: string;
  stages: string[];
  groups: string[];
  topics: string[];
  cycle: string;
  ptype: string;
  contact: string;
  url: string;
  card: Card;
  text: string; // 지원대상 + 선정기준 (원문)
  benefitText: string; // 지원내용 (원문, 앞부분)
  apply: string; // 신청 방법 (원문 첫 줄)
}

export interface Profile {
  who: string; // 어머니, 아버지, 나 ...
  age: number | null;
  sex: string | null;
  summary: string; // one plain line
  facts: Record<string, boolean>;
  conditions: string[];
  receiving: string[];
  notes: string[];
}

export interface Verdict {
  id: string;
  verdict: "해당" | "확인 필요" | "해당 없음";
  why: string;
  quote: string;
  quoteOk: boolean;
  ask: string | null;
  askKey: string | null;
  general: boolean; // open to almost everyone (not tailored to this person's situation)
}

export interface StepEvent {
  stage: string;
  count?: number;
  msg: string;
  ms?: number;
  model?: string;
}

export type Emit = (e: StepEvent) => void;

export interface Ctx {
  apiKey: string;
  models: string[];
  deepModels?: string[]; // model chain for reading the full criteria (accuracy matters more than speed)
  services: Service[];
}

export function lifeStage(age: number | null): string | null {
  if (age === null) return null;
  if (age >= 65) return "노년";
  if (age >= 40) return "중장년";
  if (age >= 19) return "청년";
  if (age >= 13) return "청소년";
  if (age >= 6) return "아동";
  return "영유아";
}

const ALIAS: Record<string, string> = { 기초생활수급자: "기초생활수급(종류무관)", 기초생활수급: "기초생활수급(종류무관)", 기초연금수급자: "기초연금", 차상위계층: "차상위" };
const canon = (k: string) => ALIAS[k] ?? k;

const norm = (s: string) => s.replace(/[\s·.,"'“”‘’()\[\]~\-]/g, "");

export function quoteInText(quote: string, text: string): boolean {
  const q = norm(quote);
  if (q.length < 6) return false;
  return norm(text).includes(q);
}

export function alreadyReceiving(p: Profile, s: Service): boolean {
  const n = norm(s.name);
  return p.receiving.some((r) => {
    const x = norm(r);
    // "의료급여" received must not hide "의료급여 틀니·치과임플란트": the names must be nearly the same.
    return x.length >= 3 && (n === x || x.includes(n) || (n.includes(x) && x.length >= n.length * 0.7));
  });
}

// ---------- Step 1: understand the description ----------
export async function understand(ctx: Ctx, text: string): Promise<{ profile: Profile; model: string; ms: number }> {
  const prompt = `가족이 부모님(또는 본인) 상황을 적은 글이다. 복지 혜택 판정에 쓸 정보만 JSON으로 뽑아라.
- 글에 있는 사실만. 추측 금지. 언급 없는 상태는 facts에 넣지 않는다.
- facts 키는 아래 목록의 말만 사용하고 값은 true/false:
  ${STATUS.join(", ")}
- "기초연금 받으심"이면 facts.기초연금=true 이고 receiving에도 "기초연금".
- "혼자 사심"이면 facts.독거=true. 수급자·차상위 여부를 모른다고 하면 facts에 넣지 않는다.
- age: 만 나이 정수(모르면 null). "칠십대 후반"처럼 애매하면 범위 가운데 값.
- summary: 판정용 한 줄 요약(나이, 성별, 가구, 소득 단서, 건강).
- notes: 판정에 도움이 될 그 밖의 사실(예: "무릎 수술 예정", "월세 거주", "건강보험료 월 3만원").
출력: {"who":"어머니","age":78,"sex":"여","summary":"...","facts":{...},"conditions":["..."],"receiving":["..."],"notes":["..."]}

글: """${text.slice(0, 600)}"""`;
  const r = await askJson<Profile>(ctx.apiKey, ctx.models, prompt, { thinking: 0, timeoutMs: 40000 });
  const p = r.data;
  p.facts = Object.fromEntries(
    Object.entries(p.facts ?? {}).filter(([k, v]) => (STATUS as readonly string[]).includes(k) && typeof v === "boolean"),
  );
  p.conditions = p.conditions ?? [];
  p.receiving = p.receiving ?? [];
  p.notes = p.notes ?? [];
  p.age = typeof p.age === "number" ? Math.round(p.age) : null;
  return { profile: p, model: r.model, ms: r.ms };
}

// ---------- Step 2: rules (no model) ----------
export interface RuleResult {
  kept: Service[];
  receiving: Service[];
  dropped: { age: number; stage: number; status: number };
  assumptions: string[];
}

export function knownFn(p: Profile) {
  return (k: string): boolean | undefined => {
    if (k === "기초생활수급(종류무관)") {
      const any = ["생계급여", "의료급여", "주거급여", "교육급여", "기초생활수급(종류무관)"].map((x) => p.facts[x]);
      if (any.some((v) => v === true)) return true;
      if (p.facts[k] === false) return false;
      return undefined;
    }
    if (k === "장애인" && p.facts["중증장애인"]) return true;
    // benefits for a child the person is raising (조손·한부모 households) count for the household
    if ((k === "학생본인" || k === "아동본인") && (p.facts["학생자녀"] || (k === "아동본인" && p.facts["영유아자녀"]))) return true;
    if (k in p.facts) return p.facts[k];
    if (RARE.has(k)) return false; // assumed no unless mentioned
    return undefined;
  };
}

// Services that require a status the family already confirmed (e.g. 생계급여, 장애인, 참전유공자) are read in full.
// Many services have an age-only route ("65세 이상인 자") that the condition card may leave out.
export function agePath(p: Profile, s: Service): boolean {
  if (p.age === null) return false;
  for (const m of s.text.matchAll(/(\d{2})\s*세\s*이상/g)) {
    const n = Number(m[1]);
    if (n >= 55 && n <= p.age) return true;
  }
  return false;
}

// Services that the confirmed facts point to, strongest first: every required status confirmed,
// then how many alternatives are confirmed, then an age-only route.
export function statusHits(p: Profile, list: Service[]): Service[] {
  const known = knownFn(p);
  const scored: { s: Service; score: number }[] = [];
  for (const s of list) {
    const all = s.card.needs_all.map(canon).filter((k) => k !== "독거");
    const any = s.card.needs_any.map(canon).filter((k) => k !== "독거");
    const allTrue = all.length > 0 && all.every((k) => known(k) === true);
    const anyTrue = any.filter((k) => known(k) === true).length;
    const age = agePath(p, s) && !all.some((k) => known(k) !== true);
    if (!allTrue && !anyTrue && !age) continue;
    const unknownAll = all.filter((k) => known(k) === undefined).length;
    scored.push({ s, score: (allTrue ? 3 : 0) + Math.min(anyTrue, 2) + (age ? 1.5 : 0) - unknownAll - (any.length > 6 ? 0.5 : 0) });
  }
  return scored.sort((a, b) => b.score - a.score).map((x) => x.s);
}

export function applyRules(p: Profile, services: Service[]): RuleResult {
  const stage = lifeStage(p.age);
  const hasKids = p.facts["조손가구"] || p.facts["영유아자녀"] || p.facts["학생자녀"] || p.facts["한부모"];
  const known = knownFn(p);
  const out: RuleResult = { kept: [], receiving: [], dropped: { age: 0, stage: 0, status: 0 }, assumptions: [] };
  for (const s of services) {
    if (alreadyReceiving(p, s)) {
      out.receiving.push(s);
      continue;
    }
    const c = s.card;
    if (p.age !== null && ((c.age_min !== null && p.age < c.age_min) || (c.age_max !== null && p.age > c.age_max))) {
      out.dropped.age++;
      continue;
    }
    if (stage && s.stages.length && !s.stages.includes(stage)) {
      const childStages = ["영유아", "아동", "청소년"];
      if (!(hasKids && s.stages.some((x) => childStages.includes(x)))) {
        out.dropped.stage++;
        continue;
      }
    }
    if (c.needs_all.map(canon).some((k) => known(k) === false)) {
      out.dropped.status++;
      continue;
    }
    if (c.needs_any.length && c.needs_any.map(canon).every((k) => known(k) === false) && !agePath(p, s)) {
      out.dropped.status++;
      continue;
    }
    out.kept.push(s);
  }
  const silent = [...RARE].filter((k) => !(k in p.facts));
  if (silent.length) out.assumptions.push(`말씀이 없어서 해당 없다고 본 것: ${silent.slice(0, 8).join(", ")} 등`);
  return out;
}

// ---------- Step 3: quick screen with the model (cards only) ----------
function cardLine(s: Service) {
  const c = s.card;
  const need = [...c.needs_all.map((x) => `필수:${x}`), ...(c.needs_any.length ? [`택1:${c.needs_any.join("/")}`] : [])];
  return `${s.id} | ${s.name} | ${c.who.slice(0, 50)} | ${need.join(" ")} | ${(c.income ?? "").slice(0, 40)} | ${(c.other ?? "").slice(0, 50)}`;
}

// Services whose own wording mentions what the family told us (e.g. "무릎", "치매") are always read in full.
export function keywordHits(p: Profile, list: Service[]): Service[] {
  const words = new Set<string>();
  for (const t of [...p.conditions, ...p.notes]) {
    for (const w of t.split(/[\s,·/()]+/)) {
      const x = w.replace(/(으로|에서|하실|예정|진단|질환|수술|받으셨|있으심|있음|이에요|입니다|이|가|을|를|은|는|의)$/u, "");
      if (x.length >= 2 && !["어머니", "아버지", "내년", "작년", "올해", "예정"].includes(x)) words.add(x);
    }
  }
  if (!words.size) return [];
  return list.filter((s) => {
    const hay = `${s.name} ${s.card.who} ${s.card.other ?? ""}`;
    return [...words].some((w) => hay.includes(w));
  });
}

async function screenChunk(ctx: Ctx, p: Profile, list: Service[]) {
  const prompt = `아래 사람에게 해당할 수 있는 복지 서비스를 고른다.
사람: ${profileLine(p)}
규칙:
- 이 사람이 신청 대상이 될 가능성이 있으면 고른다. 소득·수급·등급·진단 여부를 모르면 "maybe"로 고른다(빼지 않는다).
- 조건이 분명히 안 맞으면 빼라(다른 질병·다른 신분·다른 연령 대상).
- 이 사람의 나이·건강·돌봄·소득 상황에 맞춰 만든 서비스를 우선한다.
- 국민 누구나 쓰는 일반 서비스(법률상담, 상담전화, 도서 보급 등)는 이 사람의 상황과 직접 관련될 때만 넣는다.
- 특정 지역(어느 도·군, 섬, 개발제한구역, 시범사업 지역 등) 주민만 받는 사업은 이 사람의 거주지가 그 지역이라고 나와 있을 때만 넣는다.
- 대출·보증·분양 같은 금융·주택 상품은 이 사람이 집·돈 문제를 말했을 때만 넣는다.
- 최대 15개. 가능성 높은 것부터.
출력: {"pick":[{"id":"WLF...","level":"high|maybe"}]}

서비스 (id | 이름 | 대상 | 필요 신분 | 소득 기준 | 기타 조건):
${list.map(cardLine).join("\n")}`;
  return askJson<{ pick: { id: string; level: string }[] }>(ctx.apiKey, ctx.models, prompt, { thinking: 0, timeoutMs: 45000 });
}

export async function screen(ctx: Ctx, p: Profile, list: Service[], budget = 100) {
  const size = 100;
  const chunks: Service[][] = [];
  for (let i = 0; i < list.length; i += size) chunks.push(list.slice(i, i + size));
  const t0 = Date.now();
  // A failed chunk (rate limit) is skipped, not fatal: keyword hits and the other chunks still go through.
  const settled = await Promise.allSettled(chunks.map((c) => screenChunk(ctx, p, c)));
  const outs = settled.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
  if (!outs.length && settled.length) throw (settled[0] as PromiseRejectedResult).reason;
  const ids = new Set(list.map((s) => s.id));
  const seen = new Set<string>();
  const high: { id: string; level: string }[] = [];
  const maybe: { id: string; level: string }[] = [];
  const add = (arr: { id: string; level: string }[], id: string, level: string) => {
    if (!ids.has(id) || seen.has(id)) return;
    seen.add(id);
    arr.push({ id, level });
  };
  const kw: { id: string; level: string }[] = [], st: { id: string; level: string }[] = [];
  for (const s of keywordHits(p, list)) add(kw, s.id, "keyword");
  for (const o of outs) for (const x of o.data.pick ?? []) if (x.level === "high") add(high, x.id, "high");
  for (const s of statusHits(p, list)) add(st, s.id, "status");
  for (const o of outs) for (const x of o.data.pick ?? []) add(maybe, x.id, "maybe");
  // Budget for the full-text check: words the family used, the model's strong picks,
  // services their confirmed statuses point to, then the model's weaker picks.
  const pick = [...kw, ...high, ...st, ...maybe].slice(0, budget);
  return { pick, model: outs[0]?.model ?? "", ms: Date.now() - t0 };
}

export function profileLine(p: Profile, answers: { q: string; a: string }[] = []): string {
  const facts = Object.entries(p.facts)
    .map(([k, v]) => `${k}:${v ? "예" : "아니오"}`)
    .join(", ");
  const extra = answers.map((x) => `${x.q} → ${x.a}`).join("; ");
  return [
    p.summary,
    p.age !== null ? `만 ${p.age}세` : "나이 모름",
    facts && `확인된 사실(${facts})`,
    p.conditions.length ? `건강: ${p.conditions.join(", ")}` : "",
    p.receiving.length ? `이미 받는 것: ${p.receiving.join(", ")}` : "",
    p.notes.length ? `기타: ${p.notes.join(", ")}` : "",
    extra ? `추가 답변: ${extra}` : "",
  ]
    .filter(Boolean)
    .join(" / ");
}

// ---------- Step 4: read the full eligibility text ----------
// The model sometimes skips items in a long list; ask again once for the ones it left out.
export async function deepCheck(
  ctx: Ctx,
  p: Profile,
  list: Service[],
  answers: { q: string; a: string }[] = [],
): Promise<{ verdicts: Verdict[]; model: string; ms: number }> {
  const first = await deepOnce(ctx, p, list, answers);
  const got = new Set(first.verdicts.map((v) => v.id));
  const missing = list.filter((s) => !got.has(s.id));
  if (!missing.length) return first;
  try {
    const again = await deepOnce(ctx, p, missing, answers);
    return { verdicts: [...first.verdicts, ...again.verdicts], model: first.model, ms: first.ms + again.ms };
  } catch {
    return first;
  }
}

async function deepOnce(
  ctx: Ctx,
  p: Profile,
  list: Service[],
  answers: { q: string; a: string }[] = [],
): Promise<{ verdicts: Verdict[]; model: string; ms: number }> {
  if (!list.length) return { verdicts: [], model: "", ms: 0 };
  const body = list
    .map((s) => `### ${s.id} ${s.name}\n${s.text.slice(0, 1000)}`)
    .join("\n\n");
  const prompt = `복지 서비스 원문 지원대상·선정기준을 읽고, 아래 사람이 신청 대상인지 판정한다.
사람: ${profileLine(p, answers)}
판정:
- "해당": 원문 조건을 지금 아는 사실만으로 충족. (소득 기준이 있는데 수급자·차상위·기초연금 등으로 이미 충족이 확인될 때만)
- "확인 필요": 한두 가지 사실만 더 알면 판정 가능(예: 소득, 장기요양등급, 진단 여부).
- "해당 없음": 조건이 안 맞음.
- 특정 질병·장애 종류(암, 시각장애, 치매 등)가 조건이면, 이 사람에게 바로 그 질병·장애가 있다고 나와 있을 때만 "해당".
- 무주택·소득·재산처럼 이 사람 설명에 없는 조건이 하나라도 남으면 "해당"이 아니라 "확인 필요".
각 항목:
- why: 판정 이유를 쉬운 말 한 문장(50자 이내).
- quote: 판정 근거가 된 원문 구절을 그대로 복사(30자 안팎, 원문에 있는 글자 그대로).
- ask: "확인 필요"일 때 가족이 예/아니오로 답할 수 있는 질문 한 개(30자 이내, "~인가요?/~있나요?" 꼴, "어디/얼마" 같은 열린 질문 금지). 아니면 null.
- general: 국민 누구나 이용하는 일반 서비스(법률상담, 상담전화, 도서 보급처럼 이 사람의 나이·건강·돌봄·소득과 무관)면 true, 이 사람 상황에 맞춘 서비스면 false.
- ask_key: 질문 주제를 2~6글자로(예: "소득 기준", "장기요양등급", "치매 진단"). 같은 주제면 같은 말을 써라.
- 아래 서비스 ${list.length}개 모두에 대해 하나씩, 빠짐없이 items에 넣는다("해당 없음"도 넣는다).
출력: {"items":[{"id":"WLF...","verdict":"해당|확인 필요|해당 없음","why":"...","quote":"...","ask":null,"ask_key":null,"general":false}]}

${body}`;
  const r = await askJson<{ items: { id: string; verdict: string; why: string; quote: string; ask: string | null; ask_key: string | null; general?: boolean }[] }>(
    ctx.apiKey,
    ctx.deepModels ?? ctx.models,
    prompt,
    { thinking: 512, timeoutMs: 60000 },
  );
  const byId = new Map(list.map((s) => [s.id, s]));
  const verdicts: Verdict[] = [];
  for (const it of r.data.items ?? []) {
    const s = byId.get(it.id);
    if (!s) continue;
    const v = (["해당", "확인 필요", "해당 없음"].includes(it.verdict) ? it.verdict : "확인 필요") as Verdict["verdict"];
    const quoteOk = quoteInText(it.quote ?? "", s.text);
    // a "yes" whose own reason says the condition is not met is treated as "no"
    if (it.verdict === "해당" && /(맞지 않|해당하지 않|해당되지 않|대상이 아니|충족하지 않|충족되지 않)/.test(it.why ?? "")) it.verdict = "해당 없음";
    verdicts.push({
      id: s.id,
      // A "yes" without a real sentence from the source is downgraded to "check".
      verdict: v === "해당" && !quoteOk ? "확인 필요" : v,
      why: it.why ?? "",
      quote: it.quote ?? "",
      quoteOk,
      ask: v === "해당" && !quoteOk ? it.ask ?? "자격 조건을 주민센터에서 확인해 보세요" : it.ask ?? null,
      askKey: it.ask_key ?? (v === "해당" && !quoteOk ? "원문 확인" : null),
      general: it.general === true,
    });
  }
  return { verdicts, model: r.model, ms: r.ms };
}

// ---------- Step 5: choose the questions that settle the most services ----------
const bigrams = (t: string) => {
  const x = t.replace(/\s/g, "");
  const out = new Set<string>();
  for (let i = 0; i < x.length - 1; i++) out.add(x.slice(i, i + 2));
  return out;
};
const similar = (a: string, b: string) => {
  const A = bigrams(a), B = bigrams(b);
  let n = 0;
  for (const g of A) if (B.has(g)) n++;
  return n / Math.max(1, Math.min(A.size, B.size));
};

// Group "check" items by topic, but only merge questions that really ask the same thing.
export function pickQuestions(vs: Verdict[], max = 2) {
  const groups = new Map<string, { key: string; ask: string; ids: string[] }[]>();
  for (const v of vs) {
    if (v.verdict !== "확인 필요" || !v.ask) continue;
    const key = (v.askKey ?? v.ask).trim();
    const list = groups.get(key) ?? [];
    const g = list.find((x) => similar(x.ask, v.ask!) >= 0.5);
    if (g) g.ids.push(v.id);
    else list.push({ key, ask: v.ask, ids: [v.id] });
    groups.set(key, list);
  }
  return [...groups.values()].flat().sort((a, b) => b.ids.length - a.ids.length).slice(0, max);
}

// ---------- Visit sheet ----------
const PLACE_ORDER = ["주민센터", "국민연금공단", "건강보험공단", "보건소", "고용센터", "보훈관서", "금융기관", "온라인", "기타"];

export function visitSheet(services: Service[], vs: Verdict[]) {
  const yes = vs.filter((v) => v.verdict === "해당" && !v.general);
  const byId = new Map(services.map((s) => [s.id, s]));
  const groups: Record<string, { id: string; name: string; contact: string }[]> = {};
  for (const v of yes) {
    const s = byId.get(v.id)!;
    const place = PLACE_ORDER.find((x) => s.card.apply_at.includes(x)) ?? "기타";
    (groups[place] ??= []).push({ id: s.id, name: s.name, contact: s.contact });
  }
  return PLACE_ORDER.filter((p) => groups[p]).map((place) => ({ place, items: groups[place] }));
}

export function messageToParent(p: Profile, sheet: ReturnType<typeof visitSheet>): string {
  const who = p.who && p.who !== "나" ? p.who : "";
  const center = sheet.find((g) => g.place === "주민센터");
  if (!sheet.length) return "";
  const lines: string[] = [];
  if (center) {
    const names = center.items.slice(0, 4).map((x) => x.name).join(", ");
    lines.push(`${who ? who + ", " : ""}주민센터 가실 때 신분증 챙기시고 "${names} 신청하고 싶어요"라고 말씀하시면 돼요.`);
  }
  for (const g of sheet.filter((g) => g.place !== "주민센터").slice(0, 2)) {
    lines.push(`${g.place}: ${g.items.map((x) => `${x.name}(${x.contact})`).join(", ")}`);
  }
  lines.push("받으실 수 있는지는 창구에서 최종 확인해요.");
  return lines.join("\n");
}

// ---------- Whole run ----------
export interface RunResult {
  profile: Profile;
  funnel: { total: number; afterRules: number; screened: number; yes: number; check: number };
  receiving: { id: string; name: string }[];
  verdicts: Verdict[];
  questions: { key: string; ask: string; ids: string[] }[];
  sheet: ReturnType<typeof visitSheet>;
  message: string;
  assumptions: string[];
  models: string[];
  ms: number;
  services: { id: string; name: string; url: string; benefit: string; dept: string; contact: string; apply: string }[];
}

export async function run(ctx: Ctx, text: string, emit: Emit): Promise<RunResult> {
  const t0 = Date.now();
  const models: string[] = [];
  emit({ stage: "start", count: ctx.services.length, msg: `복지로 중앙부처 서비스 ${ctx.services.length}개` });

  const u = await understand(ctx, text);
  models.push(u.model);
  const p = u.profile;
  emit({ stage: "understand", msg: p.summary, ms: u.ms, model: u.model });

  const rr = applyRules(p, ctx.services);
  emit({
    stage: "rules",
    count: rr.kept.length,
    msg: `나이·신분 조건으로 ${ctx.services.length - rr.kept.length - rr.receiving.length}개 제외`,
  });

  const sc = await screen(ctx, p, rr.kept);
  models.push(sc.model);
  emit({ stage: "screen", count: sc.pick.length, msg: `대상 요약을 대조해 ${sc.pick.length}개 남김`, ms: sc.ms, model: sc.model });

  const byId = new Map(ctx.services.map((s) => [s.id, s]));
  const picked = sc.pick.map((x) => byId.get(x.id)!).filter(Boolean);
  const groups: Service[][] = [];
  for (let i = 0; i < picked.length; i += 25) groups.push(picked.slice(i, i + 25));
  const settledDeep: PromiseSettledResult<Awaited<ReturnType<typeof deepCheck>>>[] = await Promise.allSettled(groups.map((g) => deepCheck(ctx, p, g)));
  // groups that hit a rate limit are retried one at a time before giving up
  for (let i = 0; i < settledDeep.length; i++) {
    if (settledDeep[i].status === "fulfilled") continue;
    await new Promise((r) => setTimeout(r, 3000));
    try {
      settledDeep[i] = { status: "fulfilled", value: await deepCheck(ctx, p, groups[i]) };
    } catch (e) {
      settledDeep[i] = { status: "rejected", reason: e };
    }
  }
  const parts = settledDeep.map((r, i) =>
    r.status === "fulfilled"
      ? r.value
      : {
          // Could not read these in time: show them honestly as "확인 필요" instead of dropping them.
          verdicts: groups[i].map((s) => ({
            id: s.id, verdict: "확인 필요" as const, why: "지금은 원문 대조를 마치지 못했습니다. 다시 찾기를 누르면 확인합니다.",
            quote: "", quoteOk: false, ask: null, askKey: null, general: false,
          })),
          model: "", ms: 0,
        },
  );
  if (settledDeep.length && settledDeep.every((r) => r.status === "rejected")) throw (settledDeep[0] as PromiseRejectedResult).reason;
  for (const d of parts) if (d.model) models.push(d.model);
  const verdicts = parts.flatMap((d) => d.verdicts);
  const yes = verdicts.filter((v) => v.verdict === "해당" && !v.general).length;
  const check = verdicts.filter((v) => v.verdict === "확인 필요").length;
  const general = verdicts.filter((v) => v.verdict === "해당" && v.general).length;
  emit({ stage: "deep", count: yes, msg: `선정기준 원문을 읽고 맞춤 해당 ${yes}개, 확인 필요 ${check}개${general ? `, 누구나 이용 ${general}개` : ""}`, ms: Math.max(...parts.map((d) => d.ms)) });

  const questions = pickQuestions(verdicts);
  const sheet = visitSheet(ctx.services, verdicts);
  return {
    profile: p,
    funnel: { total: ctx.services.length, afterRules: rr.kept.length, screened: picked.length, yes, check },
    receiving: rr.receiving.map((s) => ({ id: s.id, name: s.name })),
    verdicts,
    questions,
    sheet,
    message: messageToParent(p, sheet),
    assumptions: rr.assumptions,
    models,
    ms: Date.now() - t0,
    services: picked.map((s) => ({
      id: s.id, name: s.name, url: s.url, benefit: s.card.benefit, dept: s.dept, contact: s.contact, apply: s.apply,
    })),
  };
}

// Re-check only the "확인 필요" services after the family answers a question.
export async function followUp(
  ctx: Ctx,
  p: Profile,
  prev: Verdict[],
  answers: { q: string; a: string }[],
  ids: string[],
): Promise<{ verdicts: Verdict[]; changed: number; model: string; ms: number }> {
  const byId = new Map(ctx.services.map((s) => [s.id, s]));
  const list = ids.map((id) => byId.get(id)!).filter(Boolean).slice(0, 20);
  const d = await deepCheck(ctx, p, list, answers);
  const upd = new Map(d.verdicts.map((v) => [v.id, v]));
  let changed = 0;
  const merged = prev.map((v) => {
    const n = upd.get(v.id);
    if (n && n.verdict !== v.verdict) changed++;
    return n ?? v;
  });
  return { verdicts: merged, changed, model: d.model, ms: d.ms };
}
