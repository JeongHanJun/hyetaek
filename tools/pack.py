"""Build app/public/data/services.json from 복지로 details + list + structured cards."""
import json, os
HERE = os.path.dirname(os.path.abspath(__file__))
D = os.path.join(HERE, "..", "data")
det = json.load(open(os.path.join(D, "bokjiro_details_20261002.json"), encoding="utf-8"))
lst = {x["service_id"]: x for x in json.load(open(os.path.join(D, "bokjiro_list_20261002.json"), encoding="utf-8"))["data"]["items"]}
cards = json.load(open(os.path.join(D, "cards.json"), encoding="utf-8"))
items, missing = [], []
clean = lambda s: (s or "").replace("\r", "\n").strip()
for sid, e in det["data"].items():
    c = cards.get(sid)
    if not c:
        missing.append(sid); continue
    l = lst.get(sid, {})
    for k in ("needs_all", "needs_any", "apply_at"):
        c[k] = c.get(k) or []
    for k in ("age_min", "age_max"):
        c[k] = c[k] if isinstance(c.get(k), int) else None
    c.pop("id", None)
    sc = clean(e["selection_criteria"])
    text = "지원대상: " + clean(e["target_detail"]) + ("\n선정기준: " + sc if sc and "참고해 주시기" not in sc else "")
    items.append({
        "id": sid, "name": e["service_name"], "dept": e["department"],
        "stages": e["life_stages"], "groups": e["target_groups"], "topics": e["interest_topics"],
        "cycle": e.get("support_cycle", ""), "ptype": e.get("provision_type", ""),
        "contact": e.get("contact", "") or l.get("contact", ""),
        "url": l.get("detail_url", f"https://www.bokjiro.go.kr/ssis-tbu/twataa/wlfareInfo/moveTWAT52011M.do?wlfareInfoId={sid}&wlfareInfoReldBztpCd=01"),
        "card": c, "text": text[:2500], "benefitText": clean(e["benefit_detail"])[:500],
        "apply": (e.get("apply_methods") or [{}])[0].get("description", ""),
    })
meta = {"source": "한국사회보장정보원 복지로 중앙부처 복지서비스 Open API", "fetched": "2026-10-02", "count": len(items)}
out = os.path.join(HERE, "..", "app", "public", "data", "services.json")
json.dump({"meta": meta, "items": items}, open(out, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
print("packed", len(items), "missing cards", len(missing), os.path.getsize(out) // 1024, "KB")
