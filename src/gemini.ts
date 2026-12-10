// Minimal Gemini REST client with a model fallback chain (free tier friendly).

export interface LlmResult<T> {
  data: T;
  model: string;
  ms: number;
}

export class QuotaError extends Error {}

// Models that just hit a limit are skipped for a while (per isolate) instead of being tried on every call.
const cooldown = new Map<string, number>();

// Take the first complete JSON object; models sometimes add a second object or notes after it.
export function extractJson(text: string): unknown {
  const a = text.indexOf("{");
  if (a < 0) throw new Error("no JSON in model output");
  let depth = 0, inStr = false, esc = false;
  for (let i = a; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === "{") depth++;
    else if (ch === "}" && --depth === 0) return JSON.parse(text.slice(a, i + 1));
  }
  throw new Error("unfinished JSON in model output");
}

export async function askJson<T>(
  apiKey: string,
  models: string[],
  prompt: string,
  opts: { thinking?: number; timeoutMs?: number } = {},
): Promise<LlmResult<T>> {
  let lastErr: unknown = null;
  // Each model gets one short retry on a rate-limit (per-minute caps clear quickly), then the next model.
  // Per-minute limits clear quickly, so each model gets up to three tries (waits 0s, 6s, 12s); daily limits skip it.
  const tries = models.flatMap((m) => [m, m, m]);
  for (let ti = 0; ti < tries.length; ti++) {
    const model = tries[ti];
    if ((cooldown.get(model) ?? 0) > Date.now()) {
      lastErr = lastErr ?? new QuotaError(`${model} cooling down`);
      continue;
    }
    const attempt = ti % 3;
    if (attempt > 0) {
      if (!(lastErr instanceof QuotaError) || /daily/.test(String(lastErr.message))) continue;
      await new Promise((r) => setTimeout(r, 6000 * attempt));
    }
    const isGemini = model.startsWith("gemini");
    const body: Record<string, unknown> = {
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0,
        ...(isGemini ? { responseMimeType: "application/json" } : {}),
        ...(isGemini && opts.thinking !== undefined && model.includes("2.5")
          ? { thinkingConfig: { thinkingBudget: opts.thinking } }
          : {}),
      },
    };
    const t0 = Date.now();
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(model.startsWith("gemma") ? 120000 : opts.timeoutMs ?? 60000),
        },
      );
      if (res.status === 429 || res.status >= 500) {
        const body = await res.text();
        console.log(`llm ${model} ${res.status} ${Date.now() - t0}ms`);
        const daily = /PerDay/.test(body);
        lastErr = new QuotaError(`${model} ${res.status}${daily ? " daily" : ""}`);
        if (daily) cooldown.set(model, Date.now() + 30 * 60 * 1000);
        continue;
      }
      if (!res.ok) {
        lastErr = new Error(`${model} ${res.status} ${(await res.text()).slice(0, 200)}`);
        continue;
      }
      const out = (await res.json()) as {
        candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[];
      };
      const parts = out.candidates?.[0]?.content?.parts ?? [];
      const text = parts.filter((p) => !p.thought).map((p) => p.text ?? "").join("");
      return { data: extractJson(text) as T, model, ms: Date.now() - t0 };
    } catch (e) {
      console.log(`llm ${model} error ${String(e).slice(0, 80)} ${Date.now() - t0}ms`);
      lastErr = e;
    }
  }
  if (lastErr instanceof QuotaError) throw lastErr;
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}
