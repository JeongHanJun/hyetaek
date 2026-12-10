"""Measure the deployed agent against the reviewed answer key, plus two baselines.

usage: python run_eval.py BASE_URL [runs]
  agent      : POST BASE_URL/api/run (JSON mode), each case `runs` times (text gets a trailing marker to bypass cache)
  filter     : 복지로-style filter (life stage + household checkboxes), i.e. what a family member would read
  llm_only   : ask the same model family with no data: "list the welfare services this person can get"
Writes eval/results/*.json and eval/RESULTS.md.
"""
import json, os, re, sys, time, urllib.request, difflib
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "tools"))
import gem

HERE = os.path.dirname(os.path.abspath(__file__))
R = os.path.join(HERE, "results"); os.makedirs(R, exist_ok=True)
det = json.load(open(os.path.join(HERE, "..", "data", "bokjiro_details_20261002.json"), encoding="utf-8"))["data"]
cases = json.load(open(os.path.join(HERE, "cases.json"), encoding="utf-8"))
gold = json.load(open(os.path.join(HERE, "gold.json"), encoding="utf-8"))  # reviewed key: {case: {id: Y|M|N}}

READ_CPM = 500  # careful reading speed, characters per minute (assumption, stated in the report)

def chars(ids):
    return sum(len(det[i]["target_detail"]) + len(det[i]["selection_criteria"]) + len(det[i]["benefit_detail"]) for i in ids)

def post(base, text):
    req = urllib.request.Request(base + "/api/run", data=json.dumps({"text": text}).encode(),
                                 headers={"Content-Type": "application/json", "Accept": "application/json", "User-Agent": "Mozilla/5.0 eval"})
    t = time.time()
    with urllib.request.urlopen(req, timeout=240) as r:
        return json.loads(r.read()), time.time() - t

def score(pred_yes, pred_any, g):
    Y = {i for i, v in g.items() if v == "Y"}
    YM = {i for i, v in g.items() if v in ("Y", "M")}
    N = {i for i, v in g.items() if v == "N"}
    return {
        "gold_Y": len(Y), "gold_M": len(YM - Y),
        "shown": len(pred_any),
        "found_Y": len(Y & pred_any),
        "recall_Y": round(len(Y & pred_any) / len(Y), 3) if Y else None,      # sure benefits that appear in the answer
        "recall_Y_as_yes": round(len(Y & pred_yes) / len(Y), 3) if Y else None,
        "yes_n": len(pred_yes),
        "yes_wrong": len(pred_yes & N),                                         # told "해당" but the key says not eligible
        "shown_precision": round(len(pred_any & (YM | {i for i, v in g.items() if v == "U"})) / len(pred_any), 3) if pred_any else None,
        "shown_N": len(pred_any & N),
    }

FILTER = {  # what a family member would tick on 복지로's search filter for each case
    "c1": {"stages": ["노년"], "groups": []},
    "c2": {"stages": ["노년"], "groups": []},
    "c3": {"stages": ["노년", "아동"], "groups": ["저소득", "한부모·조손"]},
    "c4": {"stages": ["중장년"], "groups": []},
    "c5": {"stages": ["노년"], "groups": ["저소득", "장애인"]},
    "c6": {"stages": ["노년"], "groups": ["보훈대상자"]},
}

def baseline_filter(cid):
    f = FILTER[cid]
    out = set()
    for sid, e in det.items():
        st_ok = any(s in f["stages"] for s in e["life_stages"])
        gr_ok = not f["groups"] or any(g in f["groups"] for g in e["target_groups"])
        if st_ok and gr_ok:
            out.add(sid)
    return out

NAMES = {sid: e["service_name"] for sid, e in det.items()}
def match_name(n):
    n2 = re.sub(r"\s|\(.*?\)|·", "", n)
    best, bs = None, 0
    for sid, nm in NAMES.items():
        m2 = re.sub(r"\s|\(.*?\)|·", "", nm)
        if len(n2) >= 4 and (n2 in m2 or m2 in n2):
            return sid, 1.0
        s = difflib.SequenceMatcher(None, n2, m2).ratio()
        if s > bs:
            best, bs = sid, s
    return (best, bs) if bs >= 0.75 else (None, bs)

def baseline_llm(case, model):
    p = f"""다음 사람이 받을 수 있는 대한민국 중앙정부 복지 서비스를 빠짐없이 알려 주세요. 서비스 공식 이름만 목록으로.
사람: {case['text']}
출력: {{"services":["...","..."]}}"""
    out, dt, _ = gem.call(p, model=model, json_out=True)
    names = out.get("services", [])
    matched = {}
    for n in names:
        sid, s = match_name(n)
        matched[n] = sid
    return names, matched, dt

def main():
    base = sys.argv[1].rstrip("/")
    runs = int(sys.argv[2]) if len(sys.argv) > 2 else 1
    llm_model = os.environ.get("BASE_MODEL", "gemini-3.1-flash-lite")
    rows = []
    for c in cases:
        g = gold[c["id"]]
        row = {"case": c["id"], "text": c["text"], "agent": [], "filter": None, "llm_only": None}
        for k in range(runs):
            text = c["text"] + (" " * k)  # different cache key per run
            path = os.path.join(R, f"{c['id']}_run{k}.json")
            if not os.path.exists(path):
                continue
            res = json.load(open(path, encoding="utf-8")); dt = res.get("_wall", 0)
            if "verdicts" not in res:
                print(c["id"], "run", k, "error", res.get("error")); continue
            yes = {v["id"] for v in res["verdicts"] if v["verdict"] == "해당"}
            chk = {v["id"] for v in res["verdicts"] if v["verdict"] == "확인 필요" and "마치지 못했" not in v["why"]}
            sc = score(yes, yes | chk, g)
            sc.update({"seconds": round(dt, 1), "yes": len(yes), "check": len(chk), "questions": len(res.get("questions", [])),
                       "quote_ok": sum(v["quoteOk"] for v in res["verdicts"] if v["verdict"] == "해당"),
                       "read_chars": chars(yes | chk), "models": res.get("models")})
            row["agent"].append(sc)
        fl = baseline_filter(c["id"])
        row["filter"] = score(set(), fl, g) | {"read_chars": chars(fl), "read_minutes": round(chars(fl) / READ_CPM)}
        lp = os.path.join(R, f"{c['id']}_llm_only.json")
        if os.path.exists(lp):
            lo = json.load(open(lp, encoding="utf-8"))
        else:
            names, matched, dt = baseline_llm(c, llm_model)
            lo = {"model": llm_model, "names": names, "matched": matched}
            json.dump(lo, open(lp, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
        lo["matched"] = {n: match_name(n)[0] for n in lo["names"]}
        ids = {v for v in lo["matched"].values() if v}
        row["llm_only"] = score(set(), ids, g) | {"named": len(lo["names"]), "not_in_bokjiro": sum(1 for v in lo["matched"].values() if not v)}
        rows.append(row)
        print(c["id"], json.dumps(row["agent"], ensure_ascii=False)[:300])
    json.dump(rows, open(os.path.join(R, "summary.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)

if __name__ == "__main__":
    main()
