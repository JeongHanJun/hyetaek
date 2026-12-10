"""Small Gemini REST helper (free tier). Key is read from env GOOGLE_API_KEY or a local .env file."""
import json, os, time, urllib.request, urllib.error

HERE = os.path.dirname(os.path.abspath(__file__))

def _key():
    k = os.environ.get("GOOGLE_API_KEY")
    if k:
        return k
    for p in [os.path.join(HERE, "..", ".env")]:
        if os.path.exists(p):
            for line in open(p, encoding="utf-8"):
                if line.startswith("GOOGLE_API_KEY="):
                    return line.split("=", 1)[1].strip().strip('"')
    raise SystemExit("GOOGLE_API_KEY missing")

def call(prompt, model="gemini-2.5-flash", json_out=False, temperature=0.0, thinking=None, system=None, retries=4):
    body = {"contents": [{"role": "user", "parts": [{"text": prompt}]}],
            "generationConfig": {"temperature": temperature}}
    if system:
        body["systemInstruction"] = {"parts": [{"text": system}]}
    if json_out:
        body["generationConfig"]["responseMimeType"] = "application/json"
    if thinking is not None:
        body["generationConfig"]["thinkingConfig"] = {"thinkingBudget": thinking}
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
    data = json.dumps(body).encode("utf-8")
    for i in range(retries):
        req = urllib.request.Request(url, data=data, headers={"Content-Type": "application/json", "x-goog-api-key": _key()})
        t = time.time()
        try:
            with urllib.request.urlopen(req, timeout=180) as r:
                out = json.loads(r.read())
            parts = out["candidates"][0]["content"].get("parts", [])
            txt = "".join(p.get("text", "") for p in parts if not p.get("thought"))
            if json_out:
                a = txt.find("{")
                obj, _ = json.JSONDecoder().raw_decode(txt[a:])
                return obj, time.time() - t, out.get("usageMetadata", {})
            return txt, time.time() - t, out.get("usageMetadata", {})
        except urllib.error.HTTPError as e:
            msg = e.read().decode("utf-8", "replace")[:1500]
            if e.code == 429 and "per day" in msg.lower() or "PerDay" in msg:
                raise RuntimeError(f"DAILY {msg}")
            if e.code in (429, 500, 503) and i < retries - 1:
                time.sleep(15 * (i + 1)); continue
            raise RuntimeError(f"{e.code} {msg}")
        except (json.JSONDecodeError, KeyError) as e:
            if i < retries - 1:
                continue
            raise
