/* YouTube AI Gate — UI */
(() => {
  "use strict";

  const $ = (s, el = document) => el.querySelector(s);
  const el = {
    url: $("#url"),
    clear: $("#clearBtn"),
    paste: $("#pasteBtn"),
    run: $("#runBtn"),
    status: $("#status"),
    error: $("#error"),
    result: $("#result"),
    searchResult: $("#searchResult"),
    samples: $("#samples")
  };

  const STEPS = [
    "YouTube에서 영상 메타데이터 수집 (oEmbed + watch 페이지)",
    "제목·채널·설명란·키워드·조회수 추출",
    "설명란 외부 링크 추출·위험 분류",
    "과대광고·사기·어그로 패턴 대조",
    "출처·근거 투명성 확인",
    "PASS / CAUTION / BLOCK 최종 판정"
  ];

  const COLORS = { PASS: "#43e08a", CAUTION: "#ffc44d", BLOCK: "#ff5f6d" };
  const LABELS = { PASS: "통과 · 신뢰 가능", CAUTION: "주의 · 검증 필요", BLOCK: "차단 권장 · 쓰레기/사기 의심" };

  let busy = false;
  let stepTimer = null;
  let current = null;
  let searchState = { q: "", filter: "clean", data: null };

  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  function setError(msg) {
    el.error.hidden = !msg;
    el.error.innerHTML = msg ? `<b>검증할 수 없습니다.</b> ${esc(msg)}` : "";
  }

  /* ── 입력 ─────────────────────────────────────────────── */
  el.url.addEventListener("input", () => {
    el.clear.hidden = !el.url.value;
    setError("");
  });
  el.clear.addEventListener("click", () => {
    el.url.value = "";
    el.clear.hidden = true;
    el.url.focus();
  });
  el.url.addEventListener("keydown", (e) => { if (e.key === "Enter") submit(); });

  el.paste.addEventListener("click", async () => {
    try {
      const t = await navigator.clipboard.readText();
      if (t) {
        el.url.value = t.trim();
        el.clear.hidden = false;
        setError("");
        submit();
      }
    } catch {
      setError("브라우저가 클립보드 읽기를 막았습니다. 입력창을 길게 눌러 붙여넣어 주세요.");
      el.url.focus();
    }
  });

  el.run.addEventListener("click", () => submit());

  el.samples.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-url], button[data-q]");
    if (!b) return;
    el.url.value = b.dataset.url || b.dataset.q;
    el.clear.hidden = false;
    submit();
  });

  /* ── 입력 판별: 유튜브 링크 vs 검색어 ─────────────────── */
  /* 공유 시트에서 제목+URL이 한 덩어리로 와도 URL만 뽑아낸다 */
  const YT_URL_RE = /(?:https?:\/\/)?(?:(?:www|m|music)\.)?(?:youtube\.com\/(?:watch\?[^\s"'<>]+|shorts\/[^\s"'<>]+|live\/[^\s"'<>]+|embed\/[^\s"'<>]+)|youtu\.be\/[^\s"'<>]+)/i;

  function extractYtUrl(text) {
    const m = String(text || "").match(YT_URL_RE);
    if (!m) return "";
    const raw = m[0].replace(/[).,;:'"”’]+$/, "");
    return /^https?:\/\//i.test(raw) ? raw : "https://" + raw;
  }

  function detectTarget(raw) {
    const yt = extractYtUrl(raw);
    if (yt) return { type: "video", url: yt };
    if (/^[A-Za-z0-9_-]{11}$/.test(raw)) return { type: "video", url: raw };
    if (/^https?:\/\//i.test(raw) || /^[\w-]+(\.[\w-]+)+(\/|$|\?|:)/.test(raw)) {
      return { type: "web", url: raw };
    }
    return { type: "search", q: raw.replace(/\s+/g, " ").slice(0, 120) };
  }

  /* ── 진행 표시 ─────────────────────────────────────────── */
  function startSteps(list = STEPS) {
    el.status.hidden = false;
    el.status.innerHTML = `<ol>${list.map((s, i) => `<li data-i="${i}"><span class="spin"></span><span>${esc(s)}</span></li>`).join("")}</ol>`;
    const lis = [...el.status.querySelectorAll("li")];
    let i = 0;
    lis[0].classList.add("on");
    clearInterval(stepTimer);
    stepTimer = setInterval(() => {
      if (i < lis.length - 1) {
        lis[i].classList.remove("on");
        lis[i].classList.add("done");
        i++;
        lis[i].classList.add("on");
      }
    }, 520);
  }
  function endSteps() {
    clearInterval(stepTimer);
    el.status.hidden = true;
    el.status.innerHTML = "";
  }

  function setBusy(on, label) {
    busy = on;
    el.run.disabled = on;
    el.run.textContent = on ? (label || "처리 중…") : "검증하기";
  }

  /* ── 실행 진입점 ───────────────────────────────────────── */
  async function submit(refresh = false) {
    const raw = el.url.value.trim();
    if (!raw) { setError("링크나 검색어를 먼저 넣어 주세요."); el.url.focus(); return; }
    if (busy) return;
    const target = detectTarget(raw);
    if (target.type === "search") return runSearch(target.q);
    if (target.type === "web") return runWeb(target.url, refresh);
    return runGate(target.url, refresh);
  }

  /* ── 영상 1개 정밀 검증 ────────────────────────────────── */
  async function runGate(url, refresh = false) {
    if (busy) return;
    setBusy(true, "검증 중…");
    setError("");
    el.result.hidden = true;
    el.result.innerHTML = "";
    startSteps(STEPS);

    const t0 = performance.now();
    try {
      const r = await fetch(`/api/gate?url=${encodeURIComponent(url)}${refresh ? "&refresh=1" : ""}`, { headers: { accept: "application/json" } });
      const data = await r.json();
      if (!r.ok || !data.ok) throw new Error(data.message || `게이트 응답 오류 (${r.status})`);
      data._client_ms = Math.round(performance.now() - t0);
      current = data;
      endSteps();
      render(data);
      history.replaceState(null, "", `?url=${encodeURIComponent(url)}`);
      el.result.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (e) {
      endSteps();
      setError(e.message || "알 수 없는 오류가 발생했습니다.");
    } finally {
      setBusy(false);
    }
  }

  /* ── 일반 웹 링크 검증 (도박·피싱·사기 쇼핑몰) ──────────── */
  const WEB_STEPS = [
    "리다이렉트를 끝까지 추적 (최대 5홉)",
    "단축URL의 최종 목적지 도메인 확인",
    "RDAP에 도메인 등록일·나이 실시간 조회",
    "최종 페이지 본문을 실제로 받아 옴 (최대 4초)",
    "도박 은어 · 피싱 유인 · 사기 결제 패턴 대조",
    "PASS / CAUTION / BLOCK 최종 판정"
  ];

  async function runWeb(url, refresh = false) {
    if (busy) return;
    setBusy(true, "링크 검사 중…");
    setError("");
    el.result.hidden = true;
    el.result.innerHTML = "";
    startSteps(WEB_STEPS);

    const t0 = performance.now();
    try {
      const r = await fetch(`/api/gate?url=${encodeURIComponent(url)}${refresh ? "&refresh=1" : ""}`, { headers: { accept: "application/json" } });
      const data = await r.json();
      if (!r.ok || !data.ok) throw new Error(data.message || `게이트 응답 오류 (${r.status})`);
      data._client_ms = Math.round(performance.now() - t0);
      current = data;
      endSteps();
      render(data);
      history.replaceState(null, "", `?url=${encodeURIComponent(url)}`);
      el.result.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (e) {
      endSteps();
      setError(e.message || "알 수 없는 오류가 발생했습니다.");
    } finally {
      setBusy(false);
    }
  }

  /* ── 키워드 클린 검색 ──────────────────────────────────── */
  const SEARCH_STEPS = [
    "YouTube에 검색어로 실제 검색 요청",
    "상위 영상 수집 — 제목·채널·길이·조회수·스니펫",
    "게이트 엔진으로 영상별 1차 판정",
    "쓰레기(BLOCK) 분리 — 몇 개 걸러졌는지 계산"
  ];

  async function runSearch(q, refresh = false) {
    if (busy) return;
    setBusy(true, "검색 중…");
    setError("");
    destroyPlayer();
    el.result.hidden = true;
    el.result.innerHTML = "";
    startSteps(SEARCH_STEPS);

    const t0 = performance.now();
    try {
      const r = await fetch(`/api/search?q=${encodeURIComponent(q)}${refresh ? "&refresh=1" : ""}`, { headers: { accept: "application/json" } });
      const data = await r.json();
      if (!r.ok || !data.ok) throw new Error(data.message || `검색 응답 오류 (${r.status})`);
      endSteps();
      searchState = { q: data.query, filter: "clean", data };
      renderSearch(data, Math.round(performance.now() - t0));
      history.replaceState(null, "", `?q=${encodeURIComponent(data.query)}`);
      el.searchResult.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (e) {
      endSteps();
      el.searchResult.hidden = true;
      setError(e.message || "검색 중 오류가 발생했습니다.");
    } finally {
      setBusy(false);
    }
  }

  /* ── 검색 결과 렌더 ────────────────────────────────────── */
  const VCLS = { PASS: "pass", CAUTION: "warn", BLOCK: "block" };
  const SRC_KO = {
    youtube_search_html: "실제 YouTube 검색",
    youtube_innertube_web: "실제 YouTube 검색 (API)",
    youtube_mobile_html: "실제 YouTube 검색 (모바일)"
  };

  function renderSearch(d, clientMs) {
    const c = d.counts;
    const visible = c.pass + c.caution;
    const card = (v) => {
      const cls = VCLS[v.verdict] || "warn";
      const why = (v.top_reasons && v.top_reasons.length)
        ? esc(v.top_reasons[0])
        : esc(v.summary || "");
      return `
      <article class="vcard ${v.verdict === "BLOCK" ? "blocked" : ""}" data-url="${esc(v.url)}" tabindex="0" role="button" aria-label="${esc(v.title)} — ${v.verdict} ${v.score}점 · 정밀 검증">
        <div class="vthumb">
          <img src="https://i.ytimg.com/vi/${esc(v.id)}/mqdefault.jpg" alt="" loading="lazy" referrerpolicy="no-referrer">
          ${v.length_text ? `<span class="vlen">${esc(v.length_text)}</span>` : ""}
          <span class="vbadge-mini ${cls}">${v.verdict} ${v.score}</span>
        </div>
        <div class="vbody">
          <h3>${esc(v.title)}</h3>
          <div class="vmeta"><span>${esc(v.channel || "-")}</span>${v.views_text ? `<span>${esc(v.views_text)}</span>` : ""}${v.published_at ? `<span>${esc(v.published_at)}</span>` : ""}</div>
          ${v.snippet ? `<p class="vsnip">${esc(v.snippet)}</p>` : ""}
          <div class="vwhy"><span class="tag ${cls}">${v.verdict}</span><span>${why}</span></div>
        </div>
        <div class="vact">
          <span class="vscore ${cls}">${v.score}<small>/100</small></span>
          <span class="vgo">정밀 검증 →</span>
        </div>
      </article>`;
    };

    el.searchResult.hidden = false;
    el.searchResult.innerHTML = `
      <div class="search-head">
        <div class="sh-left">
          <div class="kicker"><span class="dot"></span> ${esc(SRC_KO[d.source] || d.source)}</div>
          <h2>“${esc(d.query)}” 검색 결과 <small>${c.total}개 · ${clientMs}ms</small></h2>
        </div>
        <div class="sh-counts">
          <span class="c pass"><i></i>통과 <b>${c.pass}</b></span>
          <span class="c warn"><i></i>주의 <b>${c.caution}</b></span>
          <span class="c block"><i></i>차단 <b>${c.block}</b></span>
        </div>
      </div>

      <div class="filterbar">
        <div class="seg">
          <button type="button" class="on" data-filter="clean">통과·주의만 보기 <b>${visible}</b></button>
          <button type="button" data-filter="all">차단 포함 전체 <b>${c.total}</b></button>
        </div>
        <span class="filtered-note ${c.block ? "on" : ""}"><i></i>쓰레기 <b>${c.block}개</b> 차단됨</span>
      </div>

      <p class="search-note">제목·채널·검색 스니펫만 본 <b>1차 판정</b>입니다. 카드를 누르면 설명란·외부 링크까지 <b>정밀 검증</b>하고, 클린 플레이어로 이어집니다.</p>

      <div class="results" id="vlist">${d.results.map(card).join("")}</div>
      <div class="empty-filter" id="emptyFilter" ${visible === 0 ? "" : "hidden"}>
        <b>이 검색어는 상위 결과가 전부 차단됐습니다.</b>
        <span>‘차단 포함 전체’를 눌러 어떤 영상이 걸러졌는지 확인할 수 있습니다.</span>
        <button type="button" class="btn ghost small" id="showAllBtn">차단 포함 전체 보기</button>
      </div>
    `;

    const list = $("#vlist");
    el.searchResult.querySelectorAll(".seg button").forEach((b) => b.addEventListener("click", () => {
      el.searchResult.querySelectorAll(".seg button").forEach((x) => x.classList.toggle("on", x === b));
      list.classList.toggle("show-blocked", b.dataset.filter === "all");
      searchState.filter = b.dataset.filter;
    }));
    const showAll = $("#showAllBtn");
    if (showAll) showAll.addEventListener("click", () => {
      const btn = el.searchResult.querySelector('.seg button[data-filter="all"]');
      if (btn) btn.click();
    });

    el.searchResult.querySelectorAll(".vcard").forEach((node) => {
      const go = () => {
        const u = node.dataset.url;
        if (!u) return;
        el.url.value = u;
        el.clear.hidden = false;
        runGate(u);
      };
      node.addEventListener("click", go);
      node.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); }
      });
    });
  }

  /* ── 렌더 ─────────────────────────────────────────────── */
  function render(d) {
    if (d && d.mode === "web") return renderWeb(d);
    return renderVideo(d);
  }

  function renderVideo(d) {
    destroyPlayer();
    const v = d.video;
    const a = d.layers.A, b = d.layers.B, c = d.layers.C;
    const color = COLORS[d.verdict] || COLORS.CAUTION;
    const linksHtml = d.links.length
      ? d.links.map((l) => `
        <div class="linkrow">
          <div>
            <div class="h"><a href="${esc(l.url)}" target="_blank" rel="noopener nofollow">${esc(l.host)}</a></div>
            <div class="n">${esc(l.note)}</div>
          </div>
          <span class="riskbadge ${esc(l.risk)}">${l.risk === "high" ? "위험" : l.risk === "medium" ? "주의" : l.risk === "safe" ? "공식" : "보통"}</span>
        </div>`).join("")
      : `<div class="linkrow"><div><div class="h">설명란에 외부 링크 없음</div><div class="n">영상 안에서만 정보를 전달합니다. 출처는 설명란 텍스트로 판단했습니다.</div></div><span class="riskbadge low">없음</span></div>`;

    const reasonsHtml = (list) => list.map((r) => `
      <div class="reason ${r.layer.toLowerCase()}">
        <span class="tag">${r.layer}${r.layer === "A" ? " 패턴" : r.layer === "B" ? " 링크" : " 출처"}</span>
        <div><div class="rt">${esc(r.label)}</div><div class="rd">${esc(r.detail)} · ${esc(r.where || "")}</div></div>
        <span class="w ${r.weight < 0 ? "neg" : "pos"}">${r.weight > 0 ? "+" : ""}${r.weight}</span>
      </div>`).join("");

    const guidesHtml = d.guides.map((g, i) => `
      <div class="guide">
        <span class="num">${i + 1}</span>
        <div><div class="gt">${esc(g.title)}</div><div class="gd">${esc(g.why)}</div></div>
        <a class="go" href="${esc(g.url)}" target="_blank" rel="noopener nofollow">열기</a>
      </div>`).join("");

    const jsonStr = JSON.stringify(d, null, 2);

    el.result.hidden = false;
    el.result.innerHTML = `
      ${searchState.data ? `<button class="back-search" type="button" id="backSearch">← “${esc(searchState.q)}” 검색 결과로 돌아가기</button>` : ""}
      <div class="verdict-card" data-v="${d.verdict}">
        <div class="ring-wrap">
          <div class="ring" style="--p:${d.score};--c:${color}">
            <div class="ring-in">
              <div class="num" style="color:${color}">${d.score}</div>
              <div class="unit">/ 100</div>
              <div class="lbl">신뢰 점수</div>
            </div>
          </div>
        </div>
        <div class="verdict-main">
          <span class="vbadge"><i></i>${esc(LABELS[d.verdict])}</span>
          <h2>${esc(d.summary)}</h2>
          <div class="vmeta">
            <span>영상 <b>${esc(v.title || "(제목 없음)")}</b></span>
            <span>채널 <b>${esc(v.channel || "-")}</b></span>
            <span>조회 <b>${esc(v.views || "-")}</b></span>
            <span>데이터 신뢰도 <b>${d.confidence}%</b></span>
            <span>응답 <b>${d.meta.latency_ms}ms</b>${d.meta.cached ? " · 캐시" : ""}</span>
          </div>
          ${d.meta.partial ? `<div class="warn-block" style="margin-top:12px"><b>설명란을 가져오지 못했습니다.</b> YouTube 봇 확인으로 메타데이터가 일부만 수집되어, 제목·채널만으로 판정했습니다. 신뢰도가 낮으니 참고용으로 보세요. <button class="btn ghost small" id="refreshBtn" type="button" style="height:30px;padding:0 10px;font-size:12px;margin-left:6px">다시 가져오기</button></div>` : ""}
          <div class="layers">
            <div class="layer a"><span>과대·사기 패턴</span><span class="bar"><i style="width:${a.risk}%"></i></span><span class="lv">${a.risk}</span></div>
            <div class="layer b"><span>외부 링크 위험</span><span class="bar"><i style="width:${b.risk}%"></i></span><span class="lv">${b.risk}</span></div>
            <div class="layer c"><span>출처 투명도</span><span class="bar"><i style="width:${c.transparency}%"></i></span><span class="lv">${c.transparency}</span></div>
          </div>
        </div>
      </div>

      <div class="tabs" role="tablist">
        <button class="tab on" data-tab="summary" role="tab">판정 요약</button>
        <button class="tab" data-tab="evidence" role="tab">근거·링크 <span class="cnt">${d.reasons.length}</span></button>
        <button class="tab" data-tab="player" role="tab">클린 재생</button>
        <button class="tab" data-tab="json" role="tab">에이전트 JSON</button>
      </div>

      <div class="pane on" data-pane="summary">
        <div class="card">
          <div class="video-card">
            <div class="thumb"><img src="${esc(v.thumbnail)}" alt="" loading="lazy" referrerpolicy="no-referrer"></div>
            <div>
              <h3>${esc(v.title || "(제목 없음)")}</h3>
              <div class="video-meta">
                <span>${v.channel_url ? `<a class="channel-link" href="${esc(v.channel_url)}" target="_blank" rel="noopener">${esc(v.channel)}</a>` : esc(v.channel)}</span>
                <span>조회 ${esc(v.views || "-")}</span>
                <span>${esc(v.published_at || "")}</span>
                <span>설명 ${Number(v.description_length || 0).toLocaleString("ko-KR")}자</span>
              </div>
            </div>
          </div>
        </div>
        <div class="card">
          <h3>왜 이 판정인가</h3>
          <p class="sub">가장 무거운 신호부터 보여줍니다. 가중치가 클수록 판정에 크게 작용했습니다.</p>
          <div class="reasons">${reasonsHtml(d.reasons.slice(0, 5))}</div>
        </div>
        <div class="card">
          <h3>통과한 대체 검증 가이드</h3>
          <p class="sub">영상 대신 원문으로 확인할 수 있는 공식 경로입니다.</p>
          <div class="guides">${guidesHtml}</div>
        </div>
      </div>

      <div class="pane" data-pane="evidence">
        <div class="card">
          <h3>탐지 근거 전체</h3>
          <p class="sub">A 패턴 · B 링크 · C 출처. 음수는 위험, 양수는 신뢰 가점입니다.</p>
          <div class="reasons">${reasonsHtml(d.reasons)}</div>
        </div>
        <div class="card">
          <h3>설명란 외부 링크 ${d.links.length}개 검사</h3>
          <p class="sub">단축 URL·메신저 유인·구매 유도·공식 출처를 구분했습니다.</p>
          <div class="linktable">${linksHtml}</div>
        </div>
      </div>

      <div class="pane" data-pane="player">
        ${playerPane(d)}
      </div>

      <div class="pane" data-pane="json">
        <div class="card">
          <h3>AI 에이전트가 받는 응답 그대로</h3>
          <p class="sub">같은 URL로 다른 AI도 호출할 수 있습니다. <code>agent.recommended_action</code>을 먼저 보세요.</p>
          <div class="agentbox">
            <div class="ag ${d.agent.recommended_action === "allow" ? "allow" : d.agent.recommended_action === "verify" ? "verify" : "block"}">
              <div class="lab">RECOMMENDED ACTION</div><div class="val">${d.agent.recommended_action.toUpperCase()}</div>
            </div>
            <div class="ag"><div class="lab">SCORE / VERDICT</div><div class="val">${d.score} · ${d.verdict}</div></div>
            <div class="ag"><div class="lab">CLEAN PLAYER</div><div class="val">algorithm_cut</div></div>
          </div>
          <p class="sub" style="margin:0 0 12px">${esc(d.agent.instruction)}</p>
          <div class="jsonbox">
            <button class="copy" data-copy="${esc(jsonStr)}">JSON 복사</button>
            <pre><code>${highlight(jsonStr)}</code></pre>
          </div>
        </div>
        <div class="card">
          <h3>이 영상으로 직접 호출</h3>
          <div class="jsonbox">
            <button class="copy" data-copy="curl -s &quot;${window.location.origin}/api/gate?url=${esc(v.url)}&quot;">복사</button>
            <pre><code>curl -s "${esc(window.location.origin)}/api/gate?url=${esc(v.url)}"</code></pre>
          </div>
        </div>
      </div>
    `;

    bindTabs();
    bindCopy();
    mountPlayer(d);
    const backSearch = $("#backSearch");
    if (backSearch) backSearch.addEventListener("click", () => el.searchResult.scrollIntoView({ behavior: "smooth", block: "start" }));
    const refreshBtn = $("#refreshBtn");
    if (refreshBtn) refreshBtn.addEventListener("click", () => runGate(v.url, true));
  }

  /* ── 웹 링크 결과 렌더 (도박 · 피싱 · 사기 쇼핑몰) ──────── */
  const WEB_LAYER_TAG = { A: "도박", B: "유인", C: "도메인" };
  const WEB_LABELS = { PASS: "통과 · 위험 신호 없음", CAUTION: "주의 · 확인 필요", BLOCK: "차단 권장 · 사기 의심" };
  const VIA_KO = { http: "HTTP 이동", meta_refresh: "meta refresh", js_location: "JS 이동", final: "최종" };

  function webReasons(list) {
    return list.map((r) => `
      <div class="reason ${r.layer.toLowerCase()}">
        <span class="tag">${WEB_LAYER_TAG[r.layer] || r.layer}</span>
        <div><div class="rt">${esc(r.label)}</div><div class="rd">${esc(r.detail)}${r.where ? " · " + esc(r.where) : ""}</div></div>
        <span class="w ${r.weight < 0 ? "neg" : r.weight > 0 ? "pos" : ""}">${r.weight > 0 ? "+" : ""}${r.weight || "0"}</span>
      </div>`).join("");
  }

  function renderWeb(d) {
    destroyPlayer();
    const w = d.web || {};
    const dom = w.domain || {};
    const page = w.page || {};
    const color = COLORS[d.verdict] || COLORS.CAUTION;
    const a = d.layers.A, b = d.layers.B, c = d.layers.C;
    const chain = w.redirect_chain || [];
    const ageCls = dom.age_days != null && dom.age_days < 90 ? "neg" : "";

    const chainHtml = chain.length ? chain.map((h, i) => `
      <div class="hopwrap">
        <div class="hop ${h.error ? "fail" : ""} ${i === chain.length - 1 ? "last" : ""}">
          <span class="hopno">${h.hop}</span>
          <div class="hopmain">
            <div class="hophost">${esc(h.host)}
              ${h.via && h.via !== "final" ? `<span class="hopvia">${esc(VIA_KO[h.via] || h.via)}</span>` : `<span class="hopvfinal">도착</span>`}
            </div>
            <div class="hopurl">${esc(h.url)}</div>
          </div>
          <span class="hopst ${h.error || (h.status >= 400) ? "err" : "ok"}">${h.error ? esc(h.error) : h.status}</span>
        </div>
        ${i < chain.length - 1 ? `<div class="hoparrow" aria-hidden="true"><svg viewBox="0 0 24 24" width="14" height="14"><path d="M12 5v12m0 0-5-5m5 5 5-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></div>` : ""}
      </div>`).join("") : `<div class="hop-empty">이동 경로를 기록하지 못했습니다. ${esc(page.note || "")}</div>`;

    const sigChips = (w.signals || []).length
      ? (w.signals || []).map((s) => `<span class="sigtag ${s.strong ? "strong" : ""}">${esc(s.sample)}</span>`).join("")
      : page.fetched
        ? `<span class="sig-none">도박·피싱·사기 결제 패턴이 발견되지 않았습니다.</span>`
        : `<span class="sig-none">페이지 본문을 받지 못해(HTTP ${esc(String(page.status || "-"))}) 문구 검사는 하지 못했습니다. 아래 근거는 도메인·이동 경로만 반영한 것입니다.</span>`;

    const guidesHtml = (d.guides || []).map((g, i) => `
      <div class="guide">
        <span class="num">${i + 1}</span>
        <div><div class="gt">${esc(g.title)}</div><div class="gd">${esc(g.why)}</div></div>
        <a class="go" href="${esc(g.url)}" target="_blank" rel="noopener nofollow">열기</a>
      </div>`).join("");

    const jsonStr = JSON.stringify(d, null, 2);

    el.result.hidden = false;
    el.result.innerHTML = `
      ${searchState.data ? `<button class="back-search" type="button" id="backSearch">← “${esc(searchState.q)}” 검색 결과로 돌아가기</button>` : ""}
      <div class="verdict-card" data-v="${d.verdict}">
        <div class="ring-wrap">
          <div class="ring" style="--p:${d.score};--c:${color}">
            <div class="ring-in">
              <div class="num" style="color:${color}">${d.score}</div>
              <div class="unit">/ 100</div>
              <div class="lbl">신뢰 점수</div>
            </div>
          </div>
        </div>
        <div class="verdict-main">
          <span class="vbadge"><i></i>${esc(WEB_LABELS[d.verdict] || LABELS[d.verdict])}</span>
          <h2>${esc(d.summary)}</h2>
          <div class="vmeta">
            <span>최종 도메인 <b>${esc(w.final_host || "-")}</b></span>
            <span>도메인 나이 <b>${esc(dom.age_text || "미확인")}</b></span>
            <span>이동 <b>${Math.max(0, (w.hops || 1) - 1)}회</b></span>
            <span>데이터 신뢰도 <b>${d.confidence}%</b></span>
            <span>응답 <b>${d.meta ? d.meta.latency_ms : (d._client_ms || "-")}ms</b></span>
          </div>
          <div class="layers">
            <div class="layer a"><span>도박 신호</span><span class="bar"><i style="width:${a.risk}%"></i></span><span class="lv">${a.risk}</span></div>
            <div class="layer b"><span>피싱·결제 사기</span><span class="bar"><i style="width:${b.risk}%"></i></span><span class="lv">${b.risk}</span></div>
            <div class="layer c"><span>도메인 신뢰도</span><span class="bar"><i style="width:${100 - c.risk}%"></i></span><span class="lv">${100 - c.risk}</span></div>
          </div>
        </div>
      </div>

      <div class="webgrid">
        <div class="card">
          <h3>이동경로 <small>${chain.length}홉${w.shortener ? " · 단축URL" : ""}</small></h3>
          <p class="sub">리다이렉트를 실제로 따라가며 목적지를 밝혔습니다.</p>
          <div class="hopchain">${chainHtml}</div>
        </div>
        <div class="card">
          <h3>도메인 신상 <small>${esc(dom.source || "")}</small></h3>
          <p class="sub">RDAP 실시간 조회 — 등록일이 짧은 도메인은 사기 사이트의 대표 신호입니다.</p>
          <div class="domrows">
            <div class="drow"><span>루트 도메인</span><b>${esc(dom.root || w.root_domain || "-")}</b></div>
            <div class="drow"><span>등록일</span><b>${dom.created_at ? esc(dom.created_at.slice(0, 10)) : "미확인"}</b></div>
            <div class="drow"><span>경과</span><b class="${ageCls}">${esc(dom.age_text || "미확인")}</b></div>
            <div class="drow"><span>등록기관</span><b>${esc(dom.registrar || "-")}</b></div>
            <div class="drow"><span>최종 URL</span><b class="url"><a href="${esc(w.final_url || "")}" target="_blank" rel="noopener nofollow noindex">${esc(w.final_host || "")}</a></b></div>
            <div class="drow"><span>페이지</span><b>${page.status || "-"}${page.content_type ? " · " + esc(String(page.content_type).split(";")[0]) : ""}</b></div>
            ${page.title ? `<div class="drow"><span>제목</span><b class="ptitle">${esc(page.title)}</b></div>` : ""}
          </div>
          ${w.impersonation ? `<div class="warn-block" style="margin-top:12px"><b>${esc(w.impersonation.brand)} 사칭 의심 도메인</b><br>${esc(w.final_host)} 는 ${esc(w.impersonation.brand)}의 실제 주소(${esc(w.impersonation.legit)})가 아닙니다. 어떤 경우에도 결제·로그인하지 마세요.</div>` : ""}
        </div>
      </div>

      <div class="card">
        <h3>페이지에서 찾은 문구 <small>${(w.signals || []).length}건</small></h3>
        <p class="sub">실제로 받아온 HTML 텍스트에서 매칭된 표현입니다.</p>
        <div class="sigchips">${sigChips}</div>
      </div>

      <div class="tabs" role="tablist">
        <button class="tab on" data-tab="summary" role="tab">판정 근거</button>
        <button class="tab" data-tab="evidence" role="tab">전체 근거 <span class="cnt">${d.reasons.length}</span></button>
        <button class="tab" data-tab="json" role="tab">에이전트 JSON</button>
      </div>

      <div class="pane on" data-pane="summary">
        <div class="card">
          <h3>왜 이 판정인가</h3>
          <p class="sub">가장 무거운 신호부터 보여줍니다.</p>
          <div class="reasons">${webReasons(d.reasons.slice(0, 5))}</div>
        </div>
        <div class="card">
          <h3>이 링크를 확인하는 방법</h3>
          <p class="sub">사이트를 믿을지 말지 직접 확인할 수 있는 공식 경로입니다.</p>
          <div class="guides">${guidesHtml}</div>
        </div>
      </div>

      <div class="pane" data-pane="evidence">
        <div class="card">
          <h3>탐지 근거 전체</h3>
          <p class="sub">도박 · 유인 · 도메인. 음수는 위험, 양수는 신뢰 가점입니다.</p>
          <div class="reasons">${webReasons(d.reasons)}</div>
        </div>
      </div>

      <div class="pane" data-pane="json">
        <div class="card">
          <h3>AI 에이전트가 받는 응답 그대로</h3>
          <p class="sub">같은 주소로 다른 AI도 호출할 수 있습니다. <code>agent.recommended_action</code>을 먼저 보세요.</p>
          <div class="agentbox">
            <div class="ag ${d.agent.recommended_action === "allow" ? "allow" : d.agent.recommended_action === "verify" ? "verify" : "block"}">
              <div class="lab">RECOMMENDED ACTION</div><div class="val">${esc(String(d.agent.recommended_action).toUpperCase())}</div>
            </div>
            <div class="ag"><div class="lab">SCORE / VERDICT</div><div class="val">${d.score} · ${d.verdict}</div></div>
            <div class="ag"><div class="lab">FINAL HOST</div><div class="val">${esc(w.final_host || "-")}</div></div>
          </div>
          <p class="sub" style="margin:0 0 12px">${esc(d.agent.instruction)}</p>
          <div class="jsonbox">
            <button class="copy" data-copy="${esc(jsonStr)}">JSON 복사</button>
            <pre><code>${highlight(jsonStr)}</code></pre>
          </div>
        </div>
        <div class="card">
          <h3>이 링크로 직접 호출</h3>
          <div class="jsonbox">
            <button class="copy" data-copy="curl -s &quot;${window.location.origin}/api/web?url=${esc(w.input_url || "")}&quot;">복사</button>
            <pre><code>curl -s "${esc(window.location.origin)}/api/web?url=${esc(w.input_url || "")}"</code></pre>
          </div>
        </div>
      </div>
    `;

    bindTabs();
    bindCopy();
    const backSearch = $("#backSearch");
    if (backSearch) backSearch.addEventListener("click", () => el.searchResult.scrollIntoView({ behavior: "smooth", block: "start" }));
  }

  function highlight(json) {
    const re = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|(-?\d+(?:\.\d+)?)/g;
    let out = "", last = 0, m;
    while ((m = re.exec(json))) {
      out += esc(json.slice(last, m.index));
      if (m[1]) {
        if (m[2]) out += `<span class="k">${esc(m[1])}</span>${esc(m[2])}`;
        else out += `<span class="s">${esc(m[1])}</span>`;
      } else if (m[3]) out += `<span class="b">${m[3]}</span>`;
      else out += `<span class="n">${m[4]}</span>`;
      last = re.lastIndex;
    }
    return out + esc(json.slice(last));
  }

  function bindTabs() {
    const tabs = [...el.result.querySelectorAll(".tab")];
    const panes = [...el.result.querySelectorAll(".pane")];
    tabs.forEach((t) => t.addEventListener("click", () => {
      tabs.forEach((x) => x.classList.toggle("on", x === t));
      panes.forEach((p) => p.classList.toggle("on", p.dataset.pane === t.dataset.tab));
      if (t.dataset.tab !== "player") destroyPlayer();
    }));
  }

  function bindCopy() {
    el.result.querySelectorAll(".copy").forEach((b) => b.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(b.dataset.copy);
        const old = b.textContent;
        b.textContent = "복사됨 ✓";
        setTimeout(() => (b.textContent = old), 1400);
      } catch { /* ignore */ }
    }));
  }

  /* ── 클린 플레이어 ─────────────────────────────────────── */
  function playerPane(d) {
    const v = d.video;
    const blocked = d.verdict === "BLOCK";
    return `
      <div class="card">
        <div class="player-head">
          <div>
            <h3>알고리즘 끊기 모드</h3>
            <p class="sub" style="margin:4px 0 0">유튜브 앱으로 나가지 않고, 이 화면에서 <b>한 편만</b> 재생합니다. 끝나면 플레이어를 덮어 다음 영상을 보여주지 않습니다.</p>
          </div>
          <span class="algobadge"><span class="pulse"></span>시청기록·연쇄 추천 차단</span>
        </div>
        ${blocked ? `<div class="warn-block"><b>이 영상은 게이트가 ‘차단 권장’으로 판정했습니다.</b><br>그래도 재생하면 사기·과대 주장에 노출될 수 있습니다. 결제·입금·개인정보 입력은 절대 하지 마세요.</div>` : ""}
        <div class="player-shell" id="playerShell">
          <div class="player-poster" id="playerPoster" style="background-image:url('${esc(v.thumbnail)}')">
            <div class="playbtn" id="playBtn">
              <span class="circle">
                <svg viewBox="0 0 24 24" width="26" height="26"><path d="M8 5.5v13l11-6.5-11-6.5Z" fill="currentColor"/></svg>
              </span>
              <span class="cap">${blocked ? "경고 확인 · 그래도 한 편만 재생" : "한 편만 재생 (자동재생 없음)"}</span>
            </div>
          </div>
          <div class="player-bar"><span class="gtag"><i></i>YOUTUBE-NOCOOKIE · REL=0</span><span>추천 사이드바 OFF</span></div>
          <div class="player-stop" id="playerStop">
            <div>
              <h4>한 편 재생 끝 — 알고리즘 차단 완료</h4>
              <p>다음 영상으로 넘어가지 않았습니다. 여기서 멈추고, 필요할 때만 다시 보세요.</p>
              <div class="stop-actions">
                <button class="btn primary small" id="replayBtn" type="button">다시 보기</button>
                <button class="btn ghost small" id="closeBtn" type="button">닫기</button>
              </div>
            </div>
          </div>
        </div>
        <ul class="player-notes">
          <li><span class="ic">✓</span><span><b>유튜브 앱·피드로 이동하지 않음</b> — 앱의 ‘다음 영상’ 추천을 타지 않습니다.</span></li>
          <li><span class="ic">✓</span><span><b>자동재생·연쇄 추천 OFF</b> — autoplay=0, rel=0, iv_load_policy=3. 일시정지 화면에 같은 채널의 ‘다음에서 보기’가 뜰 수 있지만, 재생이 끝나면 게이트가 플레이어를 덮습니다.</span></li>
          <li><span class="ic">✓</span><span><b>끝나면 즉시 정지</b> — 재생 종료를 감지해 플레이어를 덮습니다.</span></li>
          <li><span class="ic">✓</span><span><b>youtube-nocookie 도메인</b> — 임베드 쿠키 사용을 최소화합니다.</span></li>
        </ul>
        <p class="caveat">유튜브 정책상 임베드 재생에도 일부 저장소가 쓰일 수 있어 ‘완전한 익명 재생’은 아닙니다. 이 모드의 목적은 <b>시청기록 오염과 연쇄 추천 차단</b>입니다.</p>
      </div>`;
  }

  const embedOf = (d) => (d.clean_player && d.clean_player.embed_url) || (d.video && d.video.embed_url) || "";

  let ytPlayer = null;
  let playerState = { d: null, alive: false, onMsg: null, finish: null };

  /* YouTube IFrame API 를 불러온다. onStateChange(0) 으로 재생 종료를 정확히 잡기 위해 사용.
     플레이어 자체는 youtube-nocookie 호스트로 띄운다. */
  function loadYTAPI() {
    if (window.YT && window.YT.Player) return Promise.resolve(window.YT);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("iframe_api_timeout")), 7000);
      const prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => {
        clearTimeout(timer);
        try { prev && prev(); } catch {}
        resolve(window.YT);
      };
      if (!document.querySelector("script[data-ytapi]")) {
        const s = document.createElement("script");
        s.src = "https://www.youtube.com/iframe_api";
        s.async = true;
        s.dataset.ytapi = "1";
        s.onerror = () => { clearTimeout(timer); reject(new Error("iframe_api_blocked")); };
        document.head.appendChild(s);
      }
    });
  }

  function mountPlayer(d) {
    const playBtn = $("#playBtn");
    if (!playBtn) return;
    playerState = { d, alive: false, onMsg: null, finish: null };
    playBtn.addEventListener("click", () => startPlayer(d));
    const replay = $("#replayBtn");
    if (replay) replay.addEventListener("click", () => startPlayer(d));
    const close = $("#closeBtn");
    if (close) close.addEventListener("click", destroyPlayer);
  }

  function showStop() {
    const st = document.getElementById("playerStop");
    if (st) st.classList.add("on");
  }

  async function startPlayer(d) {
    const shell = $("#playerShell");
    if (!shell) return;
    const stop = $("#playerStop");
    if (stop) stop.classList.remove("on");
    destroyPlayer();
    const poster = $("#playerPoster");
    if (poster) poster.style.display = "none";

    const holder = document.createElement("div");
    holder.className = "yt-holder";
    shell.insertBefore(holder, shell.firstChild);
    playerState = { d, alive: true, onMsg: null, finish: null };

    const totalMs = (Number(d.video.length_seconds) || 0) * 1000;
    let endTimer = null;
    let poll = null;
    const startedAt = Date.now();
    const arm = () => {
      if (!totalMs) return;
      clearTimeout(endTimer);
      endTimer = setTimeout(finish, totalMs + 1500);
    };
    const disarm = () => { clearTimeout(endTimer); if (poll) { clearInterval(poll); poll = null; } };

    const finish = () => {
      if (!playerState.alive) return;
      playerState.alive = false;
      disarm();
      showStop();
      try { if (ytPlayer && ytPlayer.stopVideo) ytPlayer.stopVideo(); } catch {}
    };
    playerState.finish = finish;

    /* IFrame API 이벤트가 오지 않는 환경이 있어, 1초마다 재생 상태를 직접 확인한다.
       (ended=0, 현재시간이 길이에 도달, 또는 벽시계 기준 길이 초과) */
    poll = setInterval(() => {
      if (!playerState.alive) { clearInterval(poll); poll = null; return; }
      /* 벽시계 기준 — 영상 길이를 넘기면 무조건 멈춘다 (API 상태를 못 읽는 환경 대비) */
      if (totalMs && Date.now() - startedAt > totalMs + 2000) { finish(); return; }
      try {
        const st = ytPlayer && ytPlayer.getPlayerState ? ytPlayer.getPlayerState() : -1;
        const cur = ytPlayer && ytPlayer.getCurrentTime ? ytPlayer.getCurrentTime() : 0;
        const dur = ytPlayer && ytPlayer.getDuration ? ytPlayer.getDuration() : 0;
        if (st === 0) { finish(); return; }
        if (dur > 1 && cur > 1 && cur >= dur - 0.4) finish();
      } catch {}
    }, 1000);
    playerState.poll = poll;

    try {
      const YT = await loadYTAPI();
      if (!playerState.alive || !document.body.contains(holder)) return; /* 그 사이 닫힘 */
      ytPlayer = new YT.Player(holder, {
        host: "https://www.youtube-nocookie.com",
        videoId: d.video.id,
        width: "100%",
        height: "100%",
        playerVars: {
          rel: 0, autoplay: 1, iv_load_policy: 3, modestbranding: 1, playsinline: 1,
          origin: window.location.origin
        },
        events: {
          onReady: (e) => { try { e.target.playVideo(); } catch {} /* 이벤트가 오지 않는 환경 대비 타이머 무장 */ setTimeout(() => { if (playerState.alive) arm(); }, 1500); },
          /* 0=ended, 1=playing, 2=paused, 3=buffering. 이벤트가 오지 않는 환경을 위해
             영상 길이 타이머를 함께 걸어 ‘끝나면 반드시 멈춘다’를 보장한다. */
          onStateChange: (e) => {
            if (e.data === 0) { finish(); return; }
            if (e.data === 1) { arm(); return; }
            if (e.data === 2 || e.data === 3) disarm();
          },
          onError: () => { setError("YouTube가 이 영상의 임베드 재생을 막았습니다. 유튜브 앱에서 직접 확인해 주세요."); destroyPlayer(); }
        }
      });
      setTimeout(() => { if (playerState.alive) arm(); }, 2500);
    } catch (err) {
      /* API 로드 실패 → youtube-nocookie iframe 폴백 (infoDelivery 로 종료 감지) */
      const iframe = document.createElement("iframe");
      const base = embedOf(d).replace(/([?&])autoplay=0/, "$1autoplay=1");
      iframe.src = `${base}&enablejsapi=1&origin=${encodeURIComponent(window.location.origin)}`;
      iframe.title = d.video.title || "YouTube 영상";
      iframe.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
      iframe.allowFullscreen = true;
      iframe.referrerPolicy = "strict-origin-when-cross-origin";
      holder.replaceWith(iframe);

      const post = (obj) => { try { iframe.contentWindow.postMessage(JSON.stringify(obj), "*"); } catch {} };
      const onMsg = (e) => {
        if (!/youtube(-nocookie)?\.com$/.test(new URL(e.origin || "https://x.invalid").hostname.replace(/^www\./, ""))) return;
        let data = e.data;
        if (typeof data === "string") { try { data = JSON.parse(data); } catch { return; } }
        if (!data) return;
        if (data.event === "onStateChange" && data.info === 0) { finish(); return; }
        if (data.event === "infoDelivery" && data.info) {
          const info = data.info;
          const dur = (info.progressState && info.progressState.duration) || 0;
          const cur = info.currentTime || 0;
          if (info.playerState === 0 && cur > 0) { finish(); return; }
          /* infoDelivery 는 마지막 1~2초를 건너뛰기도 해서 90% 지점에서 미리 멈춘다 */
          if (dur > 1 && cur > 2 && cur >= dur * 0.9) finish();
        }
      };
      iframe.addEventListener("load", () => {
        setTimeout(() => {
          post({ event: "listening", id: "ytgate", channel: "widget" });
          post({ event: "command", func: "playVideo", args: [] });
        }, 400);
      });
      window.addEventListener("message", onMsg);
      playerState.onMsg = onMsg;
    }

    /* 플레이어 바에 정지 버튼 */
    const bar = shell.querySelector(".player-bar");
    if (bar && !bar.querySelector(".pstop")) {
      const btn = document.createElement("button");
      btn.className = "pstop";
      btn.type = "button";
      btn.textContent = "재생 끄기";
      btn.style.cssText = "margin-left:10px;background:rgba(255,255,255,.14);border:1px solid rgba(255,255,255,.2);color:#fff;font-size:11px;font-weight:700;padding:4px 9px;border-radius:7px";
      btn.addEventListener("click", destroyPlayer);
      bar.appendChild(btn);
    }
  }

  function destroyPlayer() {
    playerState.alive = false;
    if (playerState.poll) { clearInterval(playerState.poll); playerState.poll = null; }
    try { if (ytPlayer && ytPlayer.destroy) ytPlayer.destroy(); } catch {}
    ytPlayer = null;
    const shell = document.getElementById("playerShell");
    if (!shell) { playerState = { d: null, alive: false, onMsg: null, finish: null }; return; }
    shell.querySelectorAll("iframe, .yt-holder").forEach((el) => { try { if (el.tagName === "IFRAME") el.src = "about:blank"; } catch {} el.remove(); });
    const poster = document.getElementById("playerPoster");
    if (poster) poster.style.display = "";
    const stop = document.getElementById("playerStop");
    if (stop) stop.classList.remove("on");
    if (playerState.onMsg) window.removeEventListener("message", playerState.onMsg);
    playerState = { d: null, alive: false, onMsg: null, finish: null };
  }

  /* ── 초기 ─────────────────────────────────────────────── */
  /* 안드로이드 공유 시트(share_target)는 ?title= &text= &url= 로 들어온다.
     제목과 URL이 한 덩어리로 와도 URL만 뽑아 바로 검증한다. */
  const params = new URLSearchParams(location.search);
  const sharedBlob = [params.get("url"), params.get("text"), params.get("title")].filter(Boolean).join(" \n ");
  const sharedUrl = extractYtUrl(sharedBlob);
  const sharedQ = params.get("q");

  if (sharedQ) {
    el.url.value = sharedQ;
    el.clear.hidden = false;
    runSearch(sharedQ);
  } else if (sharedUrl) {
    el.url.value = sharedUrl;
    el.clear.hidden = false;
    runGate(sharedUrl);
  } else if (sharedBlob.trim()) {
    el.url.value = sharedBlob.trim();
    el.clear.hidden = false;
    submit();
  }

  /* PWA — 홈 화면에 추가하면 오프라인에서도 껍데기는 뜨고, 공유 시트 대상이 된다 */
  if ("serviceWorker" in navigator && location.protocol === "https:") {
    window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
  }
})();
