import { DurableObject } from "cloudflare:workers";
import { run, followUp, pickQuestions, visitSheet, messageToParent, type Ctx, type Service, type Profile, type Verdict } from "./agent";
import { QuotaError } from "./gemini";

export interface Env {
  ASSETS: Fetcher;
  LIMITER: DurableObjectNamespace<Limiter>;
  GEMINI_API_KEY: string;
  MODELS: string;
  DEEP_MODELS?: string;
  EVAL_TOKEN?: string;
  RUNS_PER_VISITOR: string;
  RUNS_PER_DAY: string;
}

// Per-visitor and global daily caps so the free model quota is not burned by one person.
export class Limiter extends DurableObject {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS hits (day TEXT, who TEXT, n INTEGER, PRIMARY KEY (day, who))");
  }
  take(who: string, perVisitor: number, perDay: number): boolean {
    const day = new Date().toISOString().slice(0, 10);
    const sql = this.ctx.storage.sql;
    const all = sql.exec("SELECT COALESCE(SUM(n),0) AS n FROM hits WHERE day = ?", day).one().n as number;
    const mine = (sql.exec("SELECT n FROM hits WHERE day = ? AND who = ?", day, who).toArray()[0]?.n as number) ?? 0;
    if (all >= perDay || mine >= perVisitor) return false;
    sql.exec(
      "INSERT INTO hits (day, who, n) VALUES (?, ?, 1) ON CONFLICT(day, who) DO UPDATE SET n = n + 1",
      day,
      who,
    );
    sql.exec("DELETE FROM hits WHERE day < ?", day);
    return true;
  }
}

// Bump when the data or prompts change so cached answers are not reused.
const VERSION = "v15";

let SERVICES: Service[] | null = null;
async function services(env: Env, url: URL): Promise<Service[]> {
  if (SERVICES) return SERVICES;
  const r = await env.ASSETS.fetch(new URL("/data/services.json", url.origin));
  const j = (await r.json()) as { items: Service[] };
  SERVICES = j.items;
  return SERVICES;
}

const json = (d: unknown, status = 200) =>
  new Response(JSON.stringify(d), { status, headers: { "Content-Type": "application/json; charset=utf-8" } });

async function sha(text: string) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(b)].slice(0, 12).map((x) => x.toString(16).padStart(2, "0")).join("");
}

async function allowed(env: Env, req: Request) {
  if (env.EVAL_TOKEN && req.headers.get("X-Eval-Token") === env.EVAL_TOKEN) return true;
  const ip = req.headers.get("CF-Connecting-IP") ?? "local";
  const stub = env.LIMITER.get(env.LIMITER.idFromName("global"));
  return stub.take(ip, Number(env.RUNS_PER_VISITOR), Number(env.RUNS_PER_DAY));
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === "/api/health") return json({ ok: true, services: (await services(env, url)).length });

    if (url.pathname === "/api/run" && req.method === "POST") {
      const { text } = (await req.json()) as { text?: string };
      const clean = (text ?? "").trim().slice(0, 600);
      if (clean.length < 5) return json({ error: "부모님 상황을 한두 문장으로 적어 주세요." }, 400);
      const wantsJson = (req.headers.get("Accept") ?? "").includes("application/json");
      const cacheKey = new Request(`https://cache.hyetaek/run/${VERSION}/${await sha(clean)}`);
      const cache = caches.default;
      const hit = req.headers.get("X-Fresh") === "1" ? undefined : await cache.match(cacheKey);
      const c: Ctx = { apiKey: env.GEMINI_API_KEY, models: env.MODELS.split(","), deepModels: (env.DEEP_MODELS ?? env.MODELS).split(","), services: await services(env, url) };

      if (wantsJson) {
        if (hit) return new Response(hit.body, { headers: { "Content-Type": "application/json; charset=utf-8", "X-Cache": "hit" } });
        if (!(await allowed(env, req))) return json({ error: "limit" }, 429);
        try {
          const steps: unknown[] = [];
          const r = await run(c, clean, (e) => steps.push(e));
          const body = JSON.stringify({ ...r, steps });
          ctx.waitUntil(cache.put(cacheKey, new Response(body, { headers: { "Cache-Control": "max-age=86400" } })));
          return new Response(body, { headers: { "Content-Type": "application/json; charset=utf-8" } });
        } catch (e) {
          return json({ error: e instanceof QuotaError ? "quota" : String(e) }, e instanceof QuotaError ? 503 : 500);
        }
      }

      // Server-sent events so the page can show each step as it happens.
      const { readable, writable } = new TransformStream();
      const w = writable.getWriter();
      const enc = new TextEncoder();
      const send = (event: string, data: unknown) => w.write(enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      ctx.waitUntil(
        (async () => {
          try {
            if (hit) {
              const r = (await hit.json()) as { steps: unknown[] };
              for (const s of r.steps) {
                await send("step", s);
                await new Promise((res) => setTimeout(res, 600));
              }
              await send("result", { ...r, cached: true });
            } else if (!(await allowed(env, req))) {
              await send("fail", { error: "limit" });
            } else {
              const steps: unknown[] = [];
              const r = await run(c, clean, (e) => {
                steps.push(e);
                send("step", e);
              });
              const body = JSON.stringify({ ...r, steps });
              await cache.put(cacheKey, new Response(body, { headers: { "Cache-Control": "max-age=86400" } }));
              await send("result", { ...r, steps });
            }
          } catch (e) {
            await send("fail", { error: e instanceof QuotaError ? "quota" : String(e).slice(0, 200) });
          } finally {
            await w.close();
          }
        })(),
      );
      return new Response(readable, {
        headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache" },
      });
    }

    if (url.pathname === "/api/answer" && req.method === "POST") {
      const b = (await req.json()) as { profile: Profile; verdicts: Verdict[]; answers: { q: string; a: string }[]; ids: string[] };
      if (!b?.profile || !Array.isArray(b.verdicts) || !Array.isArray(b.ids)) return json({ error: "bad request" }, 400);
      if (!(await allowed(env, req))) return json({ error: "limit" }, 429);
      const c: Ctx = { apiKey: env.GEMINI_API_KEY, models: env.MODELS.split(","), deepModels: (env.DEEP_MODELS ?? env.MODELS).split(","), services: await services(env, url) };
      try {
        const answers = b.answers.slice(0, 6).map((x) => ({ q: String(x.q).slice(0, 80), a: String(x.a).slice(0, 80) }));
        const r = await followUp(c, b.profile, b.verdicts.slice(0, 40), answers, b.ids.slice(0, 20));
        const sheet = visitSheet(c.services, r.verdicts);
        return json({
          verdicts: r.verdicts,
          changed: r.changed,
          questions: pickQuestions(r.verdicts),
          sheet,
          message: messageToParent(b.profile, sheet),
          ms: r.ms,
          model: r.model,
        });
      } catch (e) {
        return json({ error: e instanceof QuotaError ? "quota" : String(e) }, e instanceof QuotaError ? 503 : 500);
      }
    }

    return env.ASSETS.fetch(req);
  },
} satisfies ExportedHandler<Env>;
