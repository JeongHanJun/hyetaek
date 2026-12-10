"""Run every case against the live agent N times and save raw answers (eval/results/<case>_run<k>.json)."""
import json, os, sys, time, urllib.request
HERE = os.path.dirname(os.path.abspath(__file__))
R = os.path.join(HERE, os.environ.get("RESULTS", "results")); os.makedirs(R, exist_ok=True)
TOKEN = next(l.split("=", 1)[1].strip() for l in open(os.path.join(HERE, "..", "app", ".dev.vars")) if l.startswith("EVAL_TOKEN="))
base = sys.argv[1].rstrip("/"); runs = int(sys.argv[2])
for c in json.load(open(os.path.join(HERE, os.environ.get("CASES", "cases.json")), encoding="utf-8")):
    for k in range(runs):
        path = os.path.join(R, f"{c['id']}_run{k}.json")
        if os.path.exists(path):
            continue
        text = c["text"] + (" " * k)
        req = urllib.request.Request(base + "/api/run", data=json.dumps({"text": text}).encode(),
                                     headers={"Content-Type": "application/json", "Accept": "application/json", "User-Agent": "Mozilla/5.0 eval", "X-Fresh": "1", "X-Eval-Token": TOKEN})
        t = time.time()
        try:
            res = json.loads(urllib.request.urlopen(req, timeout=480).read())
        except urllib.error.HTTPError as e:
            print(c["id"], k, "HTTP", e.code, e.read()[:200]); continue
        res["_wall"] = round(time.time() - t, 1)
        json.dump(res, open(path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
        print(c["id"], k, res["_wall"], res.get("funnel"), res.get("models"), flush=True)
        time.sleep(int(os.environ.get("PAUSE", "40")))
