"""Draft answer key: for each case, label every service whose life stage fits (or has none)
by reading the full eligibility text. Disagreements with the agent are reviewed by hand in adjudicate.py."""
import json, os, re, sys, time, concurrent.futures as cf
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "tools"))
import gem

HERE = os.path.dirname(os.path.abspath(__file__))
det = json.load(open(os.path.join(HERE, "..", "data", "bokjiro_details_20261002.json"), encoding="utf-8"))["data"]
cases = json.load(open(os.path.join(HERE, os.environ.get("CASES", "cases.json")), encoding="utf-8"))
OUT = os.path.join(HERE, os.environ.get("GOLD_OUT", "gold_draft.json"))
MODEL = os.environ.get("GOLD_MODEL", "gemma-4-31b-it")
gold = json.load(open(OUT, encoding="utf-8")) if os.path.exists(OUT) else {}

P = """너는 복지 담당 공무원이다. 아래 사람이 각 복지 서비스의 '신청 대상'이 되는지 원문 지원대상·선정기준만 보고 판정한다.
사람: {who}
판정 규칙:
- Y: 글에 나온 사실만으로 대상 조건을 충족(소득 기준이 있으면 수급·기초연금 등으로 충족이 확인돼야 Y).
- M: 소득·재산·등급·진단 등 글에 없는 사실 하나둘만 확인하면 대상이 될 수 있음.
- N: 조건이 맞지 않음(다른 연령, 다른 신분, 다른 질병, 자녀·가족 대상인데 해당 가족 없음 등). 글에 없는 특수 신분(보훈·장애 등)은 없다고 본다.
출력: {{"labels":[{{"id":"WLF...","y":"Y|M|N","q":"근거 원문 구절"}}]}}

{items}"""

def item(sid):
    e = det[sid]
    return f"### {sid} {e['service_name']}\n지원대상: {e['target_detail'][:1200]}\n선정기준: {e['selection_criteria'][:500]}"

def pool(case):
    out = []
    for sid, e in det.items():
        st = e["life_stages"]
        if not st or any(s in case["stages"] for s in st):
            out.append(sid)
    return out

def all_objects(txt):
    """Collect every JSON object that has an "id" from free model text (lists, wrapped, or one per line)."""
    found, dec, i = [], json.JSONDecoder(), 0
    while True:
        i = txt.find("{", i)
        if i < 0:
            break
        try:
            obj, end = dec.raw_decode(txt[i:])
        except ValueError:
            i += 1; continue
        stack = [obj]
        while stack:
            o = stack.pop()
            if isinstance(o, dict):
                if "id" in o and "y" in o:
                    found.append(o)
                stack.extend(v for v in o.values() if isinstance(v, (dict, list)))
            elif isinstance(o, list):
                stack.extend(o)
        i += end
    return found

def job(case, ids):
    p = P.format(who=case["text"], items="\n\n".join(item(i) for i in ids))
    txt, dt, u = gem.call(p, model=MODEL, json_out=False, thinking=None)
    out = {"labels": all_objects(txt)}
    labs = {}
    rows = out.get("labels") if isinstance(out, dict) and "labels" in out else ([out] if isinstance(out, dict) else out)
    for x in rows:
        m = re.search(r"WLF\d+", str(x.get("id", "")))
        if m and m.group(0) in ids:
            labs[m.group(0)] = {"y": str(x.get("y", "")).strip()[:1].upper(), "q": x.get("q", "")}
    if not labs:
        raise RuntimeError("no labels: " + json.dumps(out, ensure_ascii=False)[:200])
    return case["id"], labs

def main():
    tasks = []
    for c in cases:
        g = gold.setdefault(c["id"], {})
        todo = [i for i in pool(c) if i not in g]
        for k in range(0, len(todo), 10):
            tasks.append((c, todo[k:k + 10]))
    print("tasks", len(tasks), flush=True)
    with cf.ThreadPoolExecutor(8) as ex:
        futs = [ex.submit(job, c, ids) for c, ids in tasks]
        for n, f in enumerate(cf.as_completed(futs)):
            try:
                cid, labs = f.result()
                gold[cid].update(labs)
            except Exception as e:
                print("fail", str(e)[:120], flush=True)
            if n % 10 == 0:
                json.dump(gold, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, indent=0)
                print(n, {k: len(v) for k, v in gold.items()}, flush=True)
    json.dump(gold, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, indent=0)
    print("done", {k: len(v) for k, v in gold.items()})

if __name__ == "__main__":
    main()
