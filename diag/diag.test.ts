import { it } from "vitest";
import { readFileSync, writeFileSync } from "fs";
import { applyRules, keywordHits, statusHits, type Service } from "../src/agent";
it.runIf(!!process.env.DIAG)("diag", () => {
  const svc: Service[] = JSON.parse(readFileSync("public/data/services.json", "utf8")).items;
  const gold = JSON.parse(readFileSync("../eval/gold.json", "utf8"));
  const out: Record<string, unknown> = {};
  for (const c of ["c1", "c2", "c3", "c4", "c5", "c6"]) {
    const r = JSON.parse(readFileSync(`../eval/results/${c}_run0.json`, "utf8"));
    const rr = applyRules(r.profile, svc);
    const kept = new Set(rr.kept.map((s) => s.id));
    const forced = [...keywordHits(r.profile, rr.kept), ...statusHits(r.profile, rr.kept)].map((s) => s.id);
    const screened = new Set(r.services.map((s: { id: string }) => s.id));
    const miss: Record<string, string> = {};
    for (const [id, y] of Object.entries(gold[c])) {
      if (y !== "Y") continue;
      miss[id] = !kept.has(id) ? "rules" : screened.has(id) ? "ok" : forced.includes(id) ? `forced#${forced.indexOf(id)}/${forced.length}` : "screen";
    }
    out[c] = { facts: r.profile.facts, kept: kept.size, forced: forced.length, miss };
  }
  writeFileSync("diag/out.json", JSON.stringify(out, null, 1));
});
