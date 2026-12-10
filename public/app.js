(() => {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

  const PRESETS = [
    { label: "혼자 사시는 78세 어머니", text: "어머니 78세, 혼자 사세요. 기초연금 받으시고 무릎이 안 좋아서 내년 봄에 인공관절 수술하실 예정이에요." },
    { label: "치매 진단받은 아버지", text: "아버지 82세, 작년에 치매 진단 받으셨고 어머니(79세)가 혼자 돌보세요. 두 분 다 기초연금 받으세요." },
    { label: "손주 키우는 할머니", text: "저희 어머니 69세, 이혼한 동생 대신 초등학생 손녀 둘을 키우세요. 국민기초생활수급자(생계급여)세요." },
    { label: "퇴직하신 63세 아버지", text: "아버지 63세, 올해 회사에서 퇴직하셨고 일자리를 찾고 계세요. 어머니랑 두 분이 전세 사세요." },
  ];

  let state = null; // last result
  const answers = [];

  const chips = $("#chips");
  for (const p of PRESETS) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip";
    b.textContent = p.label;
    b.onclick = () => { $("#t").value = p.text; start(p.text); };
    chips.appendChild(b);
  }

  fetch("/api/health").then((r) => r.json()).then((j) => { if (j.services) $("#svcCount").textContent = j.services; }).catch(() => {});

  $("#f").addEventListener("submit", (e) => { e.preventDefault(); start($("#t").value.trim()); });
  $("#again").onclick = () => { $("#result").hidden = true; $("#progress").hidden = true; $("#ask").scrollIntoView({ behavior: "smooth" }); $("#t").focus(); };
  $("#print").onclick = () => window.print();
  $("#copy").onclick = () => navigator.clipboard?.writeText($("#msg").textContent).then(() => { $("#copy").textContent = "복사됨"; setTimeout(() => ($("#copy").textContent = "복사"), 1500); });

  function setStage(k, n) {
    const el = document.querySelector(`.stage[data-k="${k}"]`);
    if (!el) return;
    el.classList.add("on");
    if (n !== undefined) countTo(el.querySelector(".n"), n);
  }
  function countTo(el, to) {
    const from = parseInt(el.textContent, 10) || 0;
    const t0 = performance.now();
    const d = 600;
    const tick = (t) => {
      const k = Math.min(1, (t - t0) / d);
      el.textContent = Math.round(from + (to - from) * (1 - Math.pow(1 - k, 3)));
      if (k < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
  function logLine(msg, ms, running) {
    const li = document.createElement("li");
    if (running) li.className = "run";
    li.innerHTML = `<span>${esc(msg)}</span>${ms ? `<span class="t">${(ms / 1000).toFixed(1)}초</span>` : ""}`;
    $("#log").appendChild(li);
    return li;
  }

  const STAGE_RUNNING = {
    start: "부모님 상황을 이해하는 중",
    understand: "나이·신분 조건으로 거르는 중",
    rules: "남은 서비스의 대상 요약을 대조하는 중",
    screen: "선정기준 원문을 한 줄씩 읽는 중",
  };

  async function start(text) {
    if (text.length < 5) { $("#t").focus(); return; }
    answers.length = 0;
    $("#go").disabled = true;
    $("#result").hidden = true;
    $("#progress").hidden = false;
    $("#log").innerHTML = "";
    document.querySelectorAll(".stage").forEach((s) => { s.classList.remove("on"); if (s.dataset.k !== "start") s.querySelector(".n").textContent = "–"; });
    $("#progress").scrollIntoView({ behavior: "smooth", block: "start" });
    const t0 = performance.now();
    let running = logLine(STAGE_RUNNING.start, 0, true);
    try {
      const res = await fetch("/api/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) });
      if (!res.ok || !res.body) throw new Error((await res.json().catch(() => ({}))).error || "요청 실패");
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf("\n\n")) >= 0) {
          const chunk = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const ev = /event: (\w+)/.exec(chunk)?.[1];
          const data = JSON.parse(/data: (.*)/s.exec(chunk)?.[1] ?? "null");
          if (ev === "step") {
            running?.remove();
            if (data.stage === "start") { setStage("start", data.count); logLine(data.msg); }
            else if (data.stage === "understand") logLine(`이해한 상황: ${data.msg}`, data.ms);
            else if (data.stage === "rules") { setStage("rules", data.count); logLine(`${data.msg} → ${data.count}개`); }
            else if (data.stage === "screen") { setStage("screen", data.count); logLine(data.msg, data.ms); }
            else if (data.stage === "deep") { setStage("deep", data.count); logLine(data.msg, data.ms); }
            const nxt = STAGE_RUNNING[data.stage];
            running = nxt ? logLine(nxt, 0, true) : null;
          } else if (ev === "result") {
            running?.remove();
            logLine(data.cached
              ? `같은 문장을 오늘 이미 판정해서 그 결과를 불러왔습니다 (처음 판정에 걸린 시간 ${(data.ms / 1000).toFixed(1)}초)`
              : `끝. 걸린 시간 ${((performance.now() - t0) / 1000).toFixed(1)}초`);
            state = data;
            render();
          } else if (ev === "fail") {
            throw new Error(data.error);
          }
        }
      }
    } catch (e) {
      running?.remove();
      const m = String(e.message || e);
      const pi = PRESETS.findIndex((p) => p.text === text);
      if ((m === "quota" || m === "limit") && pi >= 0 && (await replayPreset(pi, t0))) return;
      const li = logLine(m === "quota" || m === "limit"
        ? "오늘 무료 사용량을 다 썼습니다. 위의 예시 버튼은 미리 실행한 결과로 바로 볼 수 있습니다."
        : `오류: ${m}`);
      li.className = "err";
    } finally {
      $("#go").disabled = false;
    }
  }

  // When today's free model quota is used up, the example buttons fall back to a saved earlier run.
  async function replayPreset(i, t0) {
    try {
      const r = await fetch(`/presets/p${i}.json`);
      if (!r.ok) return false;
      const data = await r.json();
      logLine("오늘 무료 사용량을 다 써서, 같은 문장으로 미리 실행해 둔 결과를 보여 드립니다.");
      for (const s of data.steps || []) {
        if (s.stage === "rules") setStage("rules", s.count);
        if (s.stage === "screen") setStage("screen", s.count);
        if (s.stage === "deep") setStage("deep", s.count);
        logLine(s.stage === "understand" ? `이해한 상황: ${s.msg}` : s.msg, s.ms);
        await new Promise((res) => setTimeout(res, 300));
      }
      state = data;
      render();
      $("#go").disabled = false;
      return true;
    } catch { return false; }
  }

  function svcMap() {
    return state._map || (state._map = new Map((state.services || []).map((s) => [s.id, s])));
  }

  function card(v, kind) {
    const s = (state.services || []).find((x) => x.id === v.id) || { name: v.id };
    return `<div class="card ${kind}" id="c-${v.id}">
      <div class="name"><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.name)}</a></div>
      <div class="ben">${esc(s.benefit || "")}</div>
      <div class="why">${esc(v.why)}</div>
      ${v.quote && v.quoteOk ? `<div class="quote">${esc(v.quote)}</div>` : ""}
      <div class="meta">${esc(s.dept || "")}${s.contact ? " · 문의 " + esc(s.contact) : ""}${s.apply ? " · " + esc(s.apply.slice(0, 60)) : ""}</div>
    </div>`;
  }

  function render(changedIds = []) {
    const r = state;
    const yes = r.verdicts.filter((v) => v.verdict === "해당" && !v.general);
    const gen = r.verdicts.filter((v) => v.verdict === "해당" && v.general);
    const chk = r.verdicts.filter((v) => v.verdict === "확인 필요");
    const p = r.profile;
    $("#summary").innerHTML = `<b>${esc(p.who || "")}</b> · ${esc(p.summary)}<br>
      복지로 서비스 <b>${r.funnel.total}</b>개 중 원문까지 확인한 <b>${r.funnel.screened}</b>개를 판정했습니다.
      맞춤 혜택 <b>${yes.length}</b>개 · 확인 필요 <b>${chk.length}</b>개 · 이미 받는 중 ${r.receiving.length}개`;
    $("#yesN").textContent = yes.length;
    $("#chkN").textContent = chk.length;
    $("#yes").innerHTML = yes.length ? yes.map((v) => card(v, "")).join("") : `<p class="empty">지금 아는 정보로 확정된 것은 없습니다. 아래 질문에 답해 보세요.</p>`;
    $("#chk").innerHTML = chk.length ? chk.map((v) => card(v, "chk")).join("") : `<p class="empty">없음</p>`;
    $("#gen").innerHTML = gen.map((v) => card(v, "")).join("");
    $("#genBox").hidden = !gen.length;
    $("#genN").textContent = gen.length;
    $("#recv").innerHTML = r.receiving.map((x) => `<li>${esc(x.name)}</li>`).join("") || "<li>없음</li>";
    $("#recvBox").hidden = !r.receiving.length;
    $("#assume").innerHTML = (r.assumptions || []).map((x) => `<li>${esc(x)}</li>`).join("") || "<li>없음</li>";
    renderQuestions();
    $("#sheetBody").innerHTML = r.sheet.length
      ? r.sheet.map((g) => `<div class="place"><div class="pn">${esc(g.place)}</div><ul>${g.items.map((x) => `<li>${esc(x.name)}${x.contact ? ` <span class="hint">(${esc(x.contact)})</span>` : ""}</li>`).join("")}</ul></div>`).join("")
      : `<p class="empty">확정된 혜택이 생기면 여기에 신청 기관별로 묶어 보여 드립니다.</p>`;
    $("#msg").textContent = r.message || "";
    $("#fine").textContent = `판정에 쓴 모델: ${[...new Set(r.models || [])].join(", ")} · 원문에 없는 근거로 "해당"이 나오면 자동으로 "확인 필요"로 내립니다.`;
    $("#result").hidden = false;
    for (const id of changedIds) document.getElementById("c-" + id)?.classList.add("flash");
    if (!changedIds.length) $("#result").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function renderQuestions() {
    const qs = state.questions || [];
    $("#questions").innerHTML = qs.map((q, i) => `<div class="q" data-i="${i}">
        <div class="qt">${esc(q.ask)}</div>
        <div class="qs">이 질문에 답하시면 혜택 ${q.ids.length}개가 정해집니다.</div>
        <div class="btns"><button type="button" data-a="예">예</button><button type="button" class="no" data-a="아니오">아니오</button><button type="button" class="no" data-a="모름">모름</button></div>
      </div>`).join("");
    document.querySelectorAll(".q button").forEach((b) => (b.onclick = () => answer(+b.closest(".q").dataset.i, b.dataset.a, b)));
  }

  async function answer(i, a, btn) {
    const q = state.questions[i];
    const box = btn.closest(".q");
    box.querySelectorAll("button").forEach((x) => (x.disabled = true));
    box.querySelector(".qs").textContent = "다시 확인하는 중…";
    if (a === "모름") { box.classList.add("done"); box.querySelector(".qs").textContent = "주민센터에서 함께 확인하시면 됩니다."; return; }
    answers.push({ q: q.ask, a });
    try {
      const res = await fetch("/api/answer", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ profile: state.profile, verdicts: state.verdicts, answers, ids: q.ids }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error);
      const before = new Map(state.verdicts.map((v) => [v.id, v.verdict]));
      Object.assign(state, { verdicts: j.verdicts, questions: j.questions, sheet: j.sheet, message: j.message });
      const changed = j.verdicts.filter((v) => before.get(v.id) !== v.verdict).map((v) => v.id);
      render(changed);
    } catch (e) {
      box.querySelector(".qs").textContent = "지금은 다시 확인할 수 없습니다. 잠시 뒤에 해 보세요.";
    }
  }
})();
