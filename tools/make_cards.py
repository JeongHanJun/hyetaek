"""Turn each 복지로 service's free-text eligibility into a compact structured card (offline, once)."""
import json, os, re, sys, time
import gem

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, "..", "data", "bokjiro_details_20261002.json")
OUT = os.path.join(HERE, "..", "data", "cards.json")

STATUS = ["생계급여", "의료급여", "주거급여", "교육급여", "기초생활수급(종류무관)", "차상위", "기초연금", "장애인", "중증장애인",
          "국가유공자·보훈", "농어업인", "한부모", "조손가구", "다문화", "북한이탈주민", "임신·출산", "영유아자녀", "학생자녀",
          "구직·실업", "근로자", "자영업·소상공인", "독거", "치매", "장기요양등급", "중증·희귀질환", "암", "재난·위기상황",
          "노숙·주거위기", "군인·제대", "범죄피해", "학생본인", "청년본인", "아동본인"]

PROMPT = """너는 한국 복지제도 문서를 구조화하는 도구다. 아래 복지 서비스마다 JSON 카드 1개를 만든다.
규칙:
- 원문에 있는 사실만. 추측 금지. 모르면 null 또는 빈 배열.
- who: 지원대상을 쉬운 말 한 줄(60자 이내).
- benefit: 무엇을 얼마나 주는지 한 줄(60자 이내, 금액·횟수가 원문에 있으면 포함).
- age_min/age_max: 신청 '본인' 나이 기준 만 나이 정수(원문에 명시된 경우만). 자녀 나이 조건은 넣지 않는다.
- needs_all: 반드시 모두 갖춰야 하는 상태. needs_any: 이 중 하나는 있어야 하는 상태. 아래 목록의 말만 사용:
  {status}
- income: 소득·재산 기준 원문 요약(예: "기준 중위소득 50% 이하", "건강보험료 하위 70%"), 없으면 null.
- other: 위 목록으로 표현 못 한 핵심 조건(예: "65세 이상 무릎 인공관절 수술 예정"), 없으면 null.
- apply_at: 신청 창구 [주민센터, 국민연금공단, 건강보험공단, 보건소, 고용센터, 보훈관서, 온라인, 금융기관, 기타] 중 해당하는 것들.
- for_whom: "본인" 또는 "가구원(자녀·가족)" — 혜택이 신청 대상자 자신을 위한 것이면 본인.
출력: {{"cards":[{{"id":..,"who":..,"benefit":..,"age_min":..,"age_max":..,"needs_all":[..],"needs_any":[..],"income":..,"other":..,"apply_at":[..],"for_whom":..}}]}}

서비스들:
{items}"""

def text(e, n=1600):
    t = f"[{e['service_id']}] {e['service_name']} ({e['department']})\n지원대상: {e['target_detail']}\n선정기준: {e['selection_criteria']}\n지원내용: {e['benefit_detail']}\n신청: " + "; ".join(a.get('description','') for a in e.get('apply_methods', [])[:1])
    return t.replace("\r", "\n")[:n]

MODEL = os.environ.get("CARD_MODEL", "gemini-2.5-flash")

def main():
    data = list(json.load(open(SRC, encoding="utf-8"))["data"].values())
    cards = json.load(open(OUT, encoding="utf-8")) if os.path.exists(OUT) else {}
    todo = [e for e in data if e["service_id"] not in cards]
    B = int(os.environ.get("CARD_BATCH", "12"))
    for i in range(0, len(todo), B):
        batch = todo[i:i + B]
        p = PROMPT.format(status=", ".join(STATUS), items="\n\n".join(text(e) for e in batch))
        try:
            out, dt, u = gem.call(p, model=MODEL, json_out=True, thinking=1024 if MODEL.startswith("gemini") else None)
        except Exception as ex:
            print("fail", i, ex); time.sleep(20); continue
        for c in out.get("cards", []):
            m = re.search(r"WLF\d+", str(c.get("id", "")))
            c["id"] = m.group(0) if m else c.get("id")
            if c.get("id") in {e["service_id"] for e in batch}:
                cards[c["id"]] = c
        json.dump(cards, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, indent=0)
        print(i, len(cards), round(dt, 1), flush=True)
        time.sleep(6)
    print("done", len(cards), "/", len(data))

if __name__ == "__main__":
    main()
