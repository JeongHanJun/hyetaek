"""Aggregate eval/results/summary.json into eval/results/metrics.json and eval/RESULTS.md."""
import json, os, statistics as st

HERE = os.path.dirname(os.path.abspath(__file__))
rows = json.load(open(os.path.join(HERE, "results", "summary.json"), encoding="utf-8"))
det = json.load(open(os.path.join(HERE, "..", "data", "bokjiro_details_20261002.json"), encoding="utf-8"))["data"]
cases = {c["id"]: c["text"] for c in json.load(open(os.path.join(HERE, "cases.json"), encoding="utf-8"))}
CPM = 500
total_chars = sum(len(e["target_detail"]) + len(e["selection_criteria"]) + len(e["benefit_detail"]) for e in det.values())

def micro(key_found, key_total, part):
    f = sum(r[part][key_found] if part != "agent" else st.mean(a[key_found] for a in r["agent"]) for r in rows)
    t = sum(r[part][key_total] if part != "agent" else r["agent"][0][key_total] for r in rows)
    return f / t

agent_runs = [a for r in rows for a in r["agent"]]
fresh = [a["seconds"] for a in agent_runs if a["seconds"] > 2]
m = {
    "services": len(det),
    "total_chars": total_chars,
    "total_hours": round(total_chars / CPM / 60, 1),
    "cases": len(rows),
    "runs": len(agent_runs),
    "agent_seconds_median": round(st.median(fresh), 1) if fresh else None,
    "agent_seconds_max": round(max(fresh), 1) if fresh else None,
    "agent_shown_avg": round(st.mean(a["shown"] for a in agent_runs), 1),
    "agent_read_min_avg": round(st.mean(a["read_chars"] for a in agent_runs) / CPM, 1),
    "agent_recall_Y": round(micro("found_Y", "gold_Y", "agent"), 3),
    "agent_yes_total": sum(a["yes_n"] for a in agent_runs),
    "agent_yes_wrong": sum(a["yes_wrong"] for a in agent_runs),
    "agent_quote_ok": sum(a["quote_ok"] for a in agent_runs),
    "filter_shown_avg": round(st.mean(r["filter"]["shown"] for r in rows), 1),
    "filter_read_min_avg": round(st.mean(r["filter"]["read_minutes"] for r in rows)),
    "filter_recall_Y": round(micro("found_Y", "gold_Y", "filter"), 3),
    "filter_precision": round(st.mean(r["filter"]["shown_precision"] for r in rows), 3),
    "llm_named": sum(r["llm_only"]["named"] for r in rows),
    "llm_not_in_bokjiro": sum(r["llm_only"]["not_in_bokjiro"] for r in rows),
    "llm_recall_Y": round(micro("found_Y", "gold_Y", "llm_only"), 3),
    "gold_Y_total": sum(r["agent"][0]["gold_Y"] for r in rows),
}
m["agent_yes_precision"] = round(1 - m["agent_yes_wrong"] / m["agent_yes_total"], 3)
json.dump(m, open(os.path.join(HERE, "results", "metrics.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)

L = ["# 측정 결과", "",
     f"- 자료: 복지로 중앙부처 복지서비스 {m['services']}개 (2026-10-02 수집, 기준연도 2026). 지원대상·선정기준·지원내용 글 {total_chars:,}자.",
     f"- 사례 {m['cases']}개 × 실행 {m['runs'] // m['cases']}회. 배포된 서비스 주소에 실제로 요청해 받은 답으로 채점.",
     "- 정답표: 사례마다 나이가 맞는 서비스 전부(276~369개)를 별도 모델(Gemma 4 31B)이 원문으로 판정한 초안에, 에이전트와 엇갈린 항목을 원문을 읽고 사람이 다시 판정. "
     "Y=말한 사실만으로 대상, M=소득 등 한두 가지 확인 필요, N=대상 아님, U=누구나 이용(상담전화 등), R=이미 받는 중.",
     f"- 읽기 시간은 분당 {CPM}자로 꼼꼼히 읽는다고 가정해 계산.", "",
     "## 요약", "",
     "| 방법 | 가족이 읽을 서비스 수 | 읽는 시간 | 확실한 혜택(Y)을 찾은 비율 | 틀린 '해당' |",
     "|---|---|---|---|---|",
     f"| 전체를 직접 읽기 | {m['services']} | 약 {m['total_hours']}시간 | 100% (다 읽으면) | – |",
     f"| 복지로식 필터(생애주기·가구상황) | 평균 {m['filter_shown_avg']} | 약 {m['filter_read_min_avg']}분 | {m['filter_recall_Y']:.0%} | 필터는 판정 안 함 |",
     f"| 자료 없이 LLM에게 묻기 | 이름 {m['llm_named']}개(6사례 합) | – | {m['llm_recall_Y']:.0%} | 복지로 목록에 없는 이름 {m['llm_not_in_bokjiro']}개 |",
     f"| 혜택한장 | 평균 {m['agent_shown_avg']} | 약 {m['agent_read_min_avg']}분 | {m['agent_recall_Y']:.0%} | {m['agent_yes_wrong']} / {m['agent_yes_total']} |",
     "", f"- 혜택한장 응답 시간 중앙값 {m['agent_seconds_median']}초, 최대 {m['agent_seconds_max']}초 (무료 모델 한도에 걸리면 길어짐).",
     f"- '해당' 판정 {m['agent_yes_total']}건 모두 원문 근거 구절이 원문에 실제로 있는지 코드로 확인 (통과 {m['agent_quote_ok']}건).", "",
     "## 사례별", "", "| 사례 | 정답 Y | 에이전트가 찾은 Y | 보여 준 수 | 틀린 '해당' | 필터 수 | 필터가 담은 Y | LLM만: 이름 수 / 목록에 없음 |",
     "|---|---|---|---|---|---|---|---|"]
for r in rows:
    a = r["agent"]
    L.append(f"| {r['case']} {cases[r['case']][:24]}… | {a[0]['gold_Y']} | {'/'.join(str(x['found_Y']) for x in a)} | {'/'.join(str(x['shown']) for x in a)} | "
             f"{'/'.join(str(x['yes_wrong']) for x in a)} | {r['filter']['shown']} | {r['filter']['found_Y']} | {r['llm_only']['named']} / {r['llm_only']['not_in_bokjiro']} |")
L += ["", "## 한계", "",
      "- 정답표 초안은 모델이 만들었고, 사람은 에이전트와 엇갈린 항목만 다시 봤다. M(확인 필요) 라벨은 넓게 잡혀 있어 재현율 계산에는 Y만 썼다.",
      "- 사례 6개는 흔한 가구 유형을 본떠 쓴 설명문이다. 실제 가족의 글은 더 짧거나 모호할 수 있다.",
      "- 지자체 서비스는 포함하지 않았다(별도 API 활용 신청 필요).",
      "- '자료 없이 LLM' 비교군에서 '목록에 없음'은 지어낸 이름일 수도, 지자체·민간 제도일 수도 있다."]
open(os.path.join(HERE, "RESULTS.md"), "w", encoding="utf-8").write("\n".join(L) + "\n")
print(json.dumps(m, ensure_ascii=False, indent=1))

# ---- improvement history (dev cases are separate from the 6 test cases) ----
def tot(d, gp, draft=False):
    import subprocess
    out = subprocess.run([sys.executable, os.path.join(HERE, "score_dir.py"), os.path.join(HERE, d), os.path.join(HERE, gp)] + (["--draft"] if draft else []),
                         capture_output=True, text=True, encoding="utf-8").stdout.strip().splitlines()[-1]
    return out.replace("TOTAL ", "")
import sys
H = ["", "## 개선 과정", "",
     "1차 버전(재현율 49%)의 놓친 혜택 41건을 단계별로 추적: 40건이 원문 판정 전에 빠졌다(규칙 단계 8건, 원문 판정 40개 상한에 잘림 18건, 대조 단계 미선정 9건 등).",
     "원인 4가지와 수정: ① '의료급여'를 받는다는 말이 '의료급여 틀니' 같은 다른 서비스까지 '이미 받는 중'으로 지움 → 이름이 거의 같을 때만 제외. "
     "② 조건 카드가 '65세 이상' 같은 나이만으로 되는 길을 빠뜨림 → 원문에 'N세 이상'(55세 이상)이 있고 나이가 맞으면 유지. "
     "③ 손주를 키우는 가구의 학생 대상 혜택이 빠짐 → 가구에 학생 자녀가 있으면 학생 대상 조건 인정. "
     "④ 원문 판정 상한 40개 → 100개, 확인된 신분과 맞는 순서로 정렬. 정밀도 보호: 이유 문장이 '맞지 않음'인데 '해당'인 답은 '해당 없음'으로, 특정 질병·무주택 조건은 설명에 있을 때만 '해당'.",
     "원인은 시험 사례의 놓친 항목에서 찾았으므로, 효과는 시험 사례와 겹치지 않는 개발 사례 4개(d1~d4, 정답표는 Gemma 초안 그대로)로 먼저 확인한 뒤 시험 사례를 한 번만 다시 쟀다.", "",
     "| 측정 | 1차 버전 | 개선 버전 |", "|---|---|---|",
     f"| 개발 사례 4개 | {tot('dev_before', 'gold_dev_draft.json', True)} | {tot('dev_after2', 'gold_dev_draft.json', True)} |",
     f"| 시험 사례 6개 (최종) | {tot('results_v12', 'gold.json')} | {tot('results_v15', 'gold.json')} |",
     f"| 시험 사례 6개 (개선 버전 첫 실행, 무료 한도로 원문을 못 읽은 38건은 제외하고 채점) | – | {tot('results_v14', 'gold.json')} |", "",
     "- 첫 실행에서 동시 호출이 한도에 걸려 일부 묶음을 읽지 못했다. 실패한 묶음을 하나씩 다시 읽도록 고친 뒤(판정 규칙은 그대로) 6개 사례를 한 번 새로 쟀다. 실행마다 결과가 흔들리므로 두 값을 모두 적는다.",
     "- 대가: 보여 주는 서비스 수가 늘었다(확인 필요 항목 포함). 응답 시간도 무료 등급의 혼잡·한도 재시도 때문에 길어졌다(시험 실행 중앙값 "
     f"{m['agent_seconds_median']}초). 같은 문장은 하루 동안 저장된 결과를 바로 보여 준다.",
     "- 원문을 끝내 못 읽은 항목('원문 대조를 마치지 못했습니다')은 보여 준 수·찾은 수에 넣지 않는다.",
     "- 개발 사례 1차 버전은 같은 모델 순서로 1차 코드(규칙·상한 40)를 다시 실행한 결과다."]
open(os.path.join(HERE, "RESULTS.md"), "a", encoding="utf-8").write("\n".join(H) + "\n")
