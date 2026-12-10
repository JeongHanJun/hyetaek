"""Score a folder of agent answers against an answer key.
usage: python score_dir.py RESULTS_DIR GOLD_JSON [--draft]
--draft: key is a raw draft {case:{id:{y,q}}}; open-to-all services (adjudicate.U) become U."""
import json, os, sys
from adjudicate import U

d, gp = sys.argv[1], sys.argv[2]
g = json.load(open(gp, encoding="utf-8"))
if "--draft" in sys.argv:
    g = {c: {i: ("U" if i in U and x["y"] != "N" else (x["y"] if x["y"] in "YMN" else "N")) for i, x in v.items()} for c, v in g.items()}
tot = {"Y": 0, "found": 0, "yes": 0, "wrong": 0, "shown": 0, "n": 0}
for c in sorted(g):
    f = [x for x in os.listdir(d) if x.startswith(c + "_run")]
    if not f:
        continue
    r = json.load(open(os.path.join(d, f[0]), encoding="utf-8"))
    yes = {v["id"] for v in r["verdicts"] if v["verdict"] == "해당"}
    shown = {v["id"] for v in r["verdicts"] if v["verdict"] != "해당 없음" and "마치지 못했" not in v["why"]}
    Y = {i for i, y in g[c].items() if y == "Y"}
    N = {i for i, y in g[c].items() if y == "N"}
    row = {"Y": len(Y), "found": len(Y & shown), "yes": len(yes), "wrong": len(yes & N), "shown": len(shown)}
    print(c, row, "sec", r.get("_wall"))
    for k in row:
        tot[k] += row[k]
    tot["n"] += 1
print("TOTAL recall_Y %.3f  wrong_yes %d/%d  shown_avg %.1f" % (tot["found"] / max(1, tot["Y"]), tot["wrong"], tot["yes"], tot["shown"] / max(1, tot["n"])))
