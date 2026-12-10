"""Download all central-government welfare services from the 복지로 open API
(한국사회보장정보원 중앙부처복지서비스, data.go.kr 15090532) into data/services_raw.json."""
import json, os, re, sys, time, urllib.parse, urllib.request
import xml.etree.ElementTree as ET

BASE = "https://apis.data.go.kr/B554287/NationalWelfareInformationsV001"
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "data")

def key():
    k = os.environ.get("DATA_GO_KR_API_KEY")
    if k:
        return k
    sys.exit("DATA_GO_KR_API_KEY not set")

def get(path, **params):
    q = "&".join(f"{k}={urllib.parse.quote(str(v))}" for k, v in params.items())
    url = f"{BASE}/{path}?serviceKey={key()}&{q}"
    for i in range(4):
        try:
            with urllib.request.urlopen(url, timeout=40) as r:
                return ET.fromstring(r.read())
        except Exception as e:
            print("retry", path, e, file=sys.stderr); time.sleep(2 + 2 * i)
    raise RuntimeError(path)

def node_dict(n):
    d = {}
    for c in n:
        if len(c):
            d.setdefault(c.tag, []).append({g.tag: (g.text or "").strip() for g in c})
        else:
            d[c.tag] = (c.text or "").replace("\r", "\n").strip()
    return d

def main():
    items, page = [], 1
    while True:
        root = get("NationalWelfarelistV001", callTp="L", pageNo=page, numOfRows=100, srchKeyCode="001")
        rows = [node_dict(s) for s in root.iter("servList")]
        total = int(root.findtext("totalCount") or 0)
        items += rows
        print("list page", page, len(items), "/", total)
        if not rows or len(items) >= total:
            break
        page += 1
    out = []
    for i, it in enumerate(items):
        d = node_dict(get("NationalWelfaredetailedV001", callTp="D", servId=it["servId"]))
        d["list"] = it
        out.append(d)
        if i % 50 == 0:
            print("detail", i, len(items))
        time.sleep(0.05)
    meta = {"source": "복지로 중앙부처 복지서비스 Open API (data.go.kr 15090532)",
            "fetched": time.strftime("%Y-%m-%d %H:%M"), "count": len(out)}
    json.dump({"meta": meta, "services": out}, open(os.path.join(OUT, "services_raw.json"), "w", encoding="utf-8"), ensure_ascii=False)
    print("saved", len(out))

if __name__ == "__main__":
    main()
