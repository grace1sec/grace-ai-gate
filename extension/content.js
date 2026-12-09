/* ══════════════════════════════════════════════════════════════════════
   YouTube AI Gate — content script
   · 홈 / 검색 / 시청 페이지의 영상 카드 썸네일에 PASS · 주의 · BLOCK 배지
   · BLOCK 영상은 흐림 + 경고 오버레이 (한 번 보기 가능)
   · 시청 페이지에는 "게이트에서 클린 재생" 버튼
   ══════════════════════════════════════════════════════════════════════ */
(() => {
  if (window.__YTG__) return;
  window.__YTG__ = true;

  const API = "https://grace1sec.com";
  const CARD_SELECTOR = [
    "ytd-rich-item-renderer",
    "ytd-video-renderer",
    "ytd-compact-video-renderer",
    "ytd-grid-video-renderer",
    "ytd-playlist-video-renderer",
    "ytd-reel-item-renderer",
    "ytd-rich-grid-media",
    "yt-lockup-view-model"
  ].join(",");

  const THUMB_SELECTOR = [
    "ytd-thumbnail",
    "a#thumbnail",
    "a.ytd-thumbnail",
    "#thumbnail-container",
    ".yt-lockup-view-model__content-image"
  ].join(",");

  const settings = { enabled: true, hideBlocked: true };
  const pageStats = { checked: 0, pass: 0, caution: 0, block: 0, failed: 0, pending: 0 };
  const verdictCache = new Map();      // id → result
  const requested = new Set();         // 이미 요청한 영상 id
  const revealed = new WeakSet();      // "한 번 보기" 누른 카드

  let scanTimer = null;
  let watchTimer = null;

  /* ── 유틸 ─────────────────────────────────────────────────────────── */
  const send = (msg) => new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(msg, (res) => {
        if (chrome.runtime.lastError) return resolve(null);
        resolve(res || null);
      });
    } catch (_) {
      resolve(null);
    }
  });

  function videoIdOf(card) {
    if (card.dataset && card.dataset.ytgId) return card.dataset.ytgId;
    const a = card.querySelector('a[href*="/watch?v="], a[href*="/shorts/"]');
    if (!a) return null;
    const href = a.getAttribute("href") || "";
    const m = href.match(/(?:[?&]v=|\/shorts\/)([A-Za-z0-9_-]{11})/);
    if (!m) return null;
    card.dataset.ytgId = m[1];
    return m[1];
  }

  function thumbOf(card) {
    let t = card.querySelector("ytd-thumbnail") || card.querySelector(THUMB_SELECTOR);
    if (!t) {
      const a = card.querySelector('a[href*="/watch?v="]');
      const img = a && a.querySelector("img");
      t = img ? (img.closest("a") || img.parentElement) : null;
    }
    if (!t) return null;
    const cs = getComputedStyle(t);
    if (cs.position === "static") t.style.position = "relative";
    t.classList.add("ytg-thumb");
    return t;
  }

  function labelFor(v) {
    if (v === "PASS") return "PASS";
    if (v === "CAUTION") return "주의";
    return "BLOCK";
  }

  function clsFor(v) {
    if (v === "PASS") return "ytg-pass";
    if (v === "CAUTION") return "ytg-caution";
    return "ytg-block";
  }

  function removeMarks(card) {
    card.querySelectorAll(".ytg-badge, .ytg-overlay").forEach((n) => n.remove());
    card.classList.remove("ytg-has-block", "ytg-hiding");
    const t = card.querySelector(".ytg-thumb");
    if (t) t.classList.remove("ytg-blur", "ytg-revealed");
  }

  /* ── 카드에 배지 적용 ────────────────────────────────────────────── */
  function applyVerdict(card, data) {
    if (!card.isConnected) return;
    const thumb = thumbOf(card);
    if (!thumb) return;

    card.querySelectorAll(".ytg-badge").forEach((n) => n.remove());
    card.querySelectorAll(".ytg-overlay").forEach((n) => n.remove());
    thumb.classList.remove("ytg-blur", "ytg-revealed");
    card.classList.remove("ytg-has-block", "ytg-hiding");

    const badge = document.createElement("div");
    badge.className = `ytg-badge ${clsFor(data.verdict)}`;
    badge.textContent = `${labelFor(data.verdict)}${typeof data.score === "number" ? " " + data.score : ""}`;
    const vid = videoIdOf(card) || "";
    badge.dataset.url = card.dataset.ytgUrl || (vid ? `https://www.youtube.com/watch?v=${vid}` : location.href);
    badge.title = [
      `AI 게이트: ${data.verdict_ko || labelFor(data.verdict)}`,
      data.title ? `제목: ${data.title}` : "",
      data.summary || "",
      ...(data.reasons || []).map((r) => `· ${r.label || ""}${r.detail ? " — " + r.detail : ""}`),
      "클릭하면 게이트에서 정밀 검증·클린 재생"
    ].filter(Boolean).join("\n");
    badge.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      openGate(badge.dataset.url || card.dataset.ytgUrl || location.href);
    }, true);

    thumb.appendChild(badge);

    if (data.verdict === "BLOCK") {
      card.classList.add("ytg-has-block");
      const overlay = document.createElement("div");
      overlay.className = "ytg-overlay";
      overlay.innerHTML =
        '<div class="ytg-overlay-inner">' +
        '<div class="ytg-overlay-title">🛡️ AI 게이트 차단</div>' +
        '<div class="ytg-overlay-sub">과대·사기 의심 (점수 ' + (data.score ?? "-") + ')</div>' +
        '<button type="button" class="ytg-see">한 번 보기</button>' +
        "</div>";
      overlay.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const btn = e.target && e.target.closest(".ytg-see");
        if (btn) {
          revealed.add(card);
          overlay.remove();
          thumb.classList.add("ytg-revealed");
          thumb.classList.remove("ytg-blur");
          card.classList.remove("ytg-hiding");
        }
      }, true);
      // 썸네일이 navigable anchor 안이면 클릭이 유튜브 이동으로 새지 않게 한 번 막는다
      overlay.addEventListener("mousedown", (e) => { e.stopPropagation(); }, true);

      if (settings.hideBlocked && !revealed.has(card)) {
        thumb.classList.add("ytg-blur");
        card.classList.add("ytg-hiding");
      }
      thumb.appendChild(overlay);
    }
  }

  function openGate(url) {
    try {
      window.open(`${API}/?url=${encodeURIComponent(url)}`, "_blank", "noopener");
    } catch (_) {
      location.href = `${API}/?url=${encodeURIComponent(url)}`;
    }
  }

  /* ── 판정 요청 ────────────────────────────────────────────────────── */
  async function request(card) {
    const id = videoIdOf(card);
    if (!id) return;
    if (card.dataset.ytgDone === "1") return;

    const cached = verdictCache.get(id);
    if (cached) {
      card.dataset.ytgDone = "1";
      applyVerdict(card, cached);
      return;
    }
    if (requested.has(id)) return;

    requested.add(id);
    pageStats.pending++;
    const res = await send({ type: "GATE_VIDEO", id });
    pageStats.pending = Math.max(0, pageStats.pending - 1);

    if (!res || !res.ok) {
      pageStats.failed++;
      requested.delete(id); // 다음 스크롤/새로고침에서 재시도
      return;
    }
    verdictCache.set(id, res);
    pageStats.checked++;
    if (res.verdict === "PASS") pageStats.pass++;
    else if (res.verdict === "CAUTION") pageStats.caution++;
    else if (res.verdict === "BLOCK") pageStats.block++;
    send({ type: "TAB_STATS", block: pageStats.block, checked: pageStats.checked });

    // 같은 영상이 사이드바/추천에 여러 번 나올 수 있다
    document.querySelectorAll(CARD_SELECTOR).forEach((c) => {
      if (c.dataset.ytgDone === "1") return;
      if (videoIdOf(c) === id) {
        c.dataset.ytgDone = "1";
        applyVerdict(c, res);
      }
    });
  }

  /* ── 관찰자 ───────────────────────────────────────────────────────── */
  const io = ("IntersectionObserver" in window)
    ? new IntersectionObserver((entries) => {
        for (const en of entries) {
          if (!en.isIntersecting) continue;
          io.unobserve(en.target);
          request(en.target);
        }
      }, { rootMargin: "600px 0px" })
    : null;

  function scan(root) {
    if (!settings.enabled) return;
    const scope = root && root.querySelectorAll ? root : document;
    const cards = [];
    if (scope.matches && scope.matches(CARD_SELECTOR)) cards.push(scope);
    scope.querySelectorAll(CARD_SELECTOR).forEach((c) => cards.push(c));

    for (const card of cards) {
      if (!card.dataset.ytgSeen) {
        card.dataset.ytgSeen = "1";
        const id = videoIdOf(card);
        if (id) {
          const href = `https://www.youtube.com/watch?v=${id}`;
          card.dataset.ytgUrl = href;
          const b = card.querySelector(".ytg-badge");
          if (b) b.dataset.url = href;
        }
      }
      if (card.dataset.ytgDone === "1") continue;
      const cached = verdictCache.get(videoIdOf(card) || "");
      if (cached) {
        card.dataset.ytgDone = "1";
        applyVerdict(card, cached);
        continue;
      }
      if (io) io.observe(card);
      else request(card);
    }
    scheduleWatchPanel();
  }

  function scheduleScan() {
    if (scanTimer) return;
    scanTimer = setTimeout(() => {
      scanTimer = null;
      try { scan(document); } catch (_) {}
    }, 250);
  }

  const mo = new MutationObserver((mutations) => {
    for (const m of mutations) {
      if (!m.addedNodes || !m.addedNodes.length) continue;
      for (const n of m.addedNodes) {
        if (n.nodeType === 1) { scheduleScan(); return; }
      }
    }
  });

  /* ── 시청 페이지 패널 ─────────────────────────────────────────────── */
  function currentVideoId() {
    if (location.pathname === "/watch") {
      const m = location.search.match(/[?&]v=([A-Za-z0-9_-]{11})/);
      return m ? m[1] : null;
    }
    if (location.pathname.startsWith("/shorts/")) {
      const m = location.pathname.match(/\/shorts\/([A-Za-z0-9_-]{11})/);
      return m ? m[1] : null;
    }
    return null;
  }

  function removeWatchPanel() {
    document.querySelectorAll(".ytg-watchbar").forEach((n) => n.remove());
  }

  async function scheduleWatchPanel() {
    if (watchTimer) return;
    watchTimer = setTimeout(async () => { watchTimer = null; await buildWatchPanel(); }, 300);
  }

  async function buildWatchPanel() {
    if (!settings.enabled) { removeWatchPanel(); return; }
    const id = currentVideoId();
    if (!id) { removeWatchPanel(); return; }
    if (document.querySelector(`.ytg-watchbar[data-id="${id}"]`)) return;
    if (document.querySelector(".ytg-watchbar")) {
      const cur = document.querySelector(".ytg-watchbar");
      if (cur.dataset.id !== id) removeWatchPanel();
      else return;
    }

    const host =
      document.querySelector("ytd-watch-metadata #title") ||
      document.querySelector("ytd-watch-metadata") ||
      document.querySelector("#above-the-fold #title") ||
      document.querySelector("#above-the-fold");
    if (!host) return;

    const bar = document.createElement("div");
    bar.className = "ytg-watchbar";
    bar.dataset.id = id;
    bar.innerHTML =
      '<span class="ytg-badge ytg-pending">AI 게이트 확인 중…</span>' +
      '<button type="button" class="ytg-clean-btn">🛡️ 게이트에서 클린 재생 (알고리즘 차단)</button>';
    bar.querySelector(".ytg-clean-btn").addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      openGate(`https://www.youtube.com/watch?v=${id}`);
    });

    if (host.id === "title" || host.tagName === "H1") host.insertAdjacentElement("afterend", bar);
    else host.insertAdjacentElement("afterbegin", bar);

    let res = verdictCache.get(id);
    if (!res) {
      pageStats.pending++;
      res = await send({ type: "GATE_VIDEO", id });
      pageStats.pending = Math.max(0, pageStats.pending - 1);
      if (res && res.ok) {
        verdictCache.set(id, res);
        pageStats.checked++;
        if (res.verdict === "BLOCK") pageStats.block++;
        else if (res.verdict === "CAUTION") pageStats.caution++;
        else pageStats.pass++;
        send({ type: "TAB_STATS", block: pageStats.block, checked: pageStats.checked });
      }
    }
    const badge = bar.querySelector(".ytg-badge");
    if (!badge) return;
    if (!res || !res.ok) {
      badge.className = "ytg-badge ytg-unknown";
      badge.textContent = "판정 불가";
      badge.title = (res && res.message) || "게이트 응답을 받지 못했습니다.";
      return;
    }
    badge.className = `ytg-badge ${clsFor(res.verdict)} ytg-lg`;
    badge.textContent = `${labelFor(res.verdict)} ${res.score}`;
    badge.title = [
      res.verdict_ko || "",
      res.summary || "",
      ...(res.reasons || []).map((r) => `· ${r.label || ""}`)
    ].filter(Boolean).join("\n");
  }

  /* ── 설정 ─────────────────────────────────────────────────────────── */
  function applyEnabled() {
    document.documentElement.classList.toggle("ytg-off", !settings.enabled);
    if (!settings.enabled) {
      document.querySelectorAll(CARD_SELECTOR).forEach(removeMarks);
      document.querySelectorAll(CARD_SELECTOR).forEach((c) => {
        c.dataset.ytgDone = "";
        c.dataset.ytgSeen = "";
      });
      removeWatchPanel();
    } else {
      document.querySelectorAll(CARD_SELECTOR).forEach((c) => {
        c.dataset.ytgDone = "";
      });
      scheduleScan();
    }
  }

  function applyHideBlocked() {
    document.querySelectorAll(CARD_SELECTOR).forEach((card) => {
      if (card.dataset.ytgDone !== "1") return;
      const id = videoIdOf(card);
      const res = id && verdictCache.get(id);
      if (!res || res.verdict !== "BLOCK") return;
      const thumb = card.querySelector(".ytg-thumb");
      if (!thumb) return;
      if (settings.hideBlocked && !revealed.has(card)) {
        thumb.classList.add("ytg-blur");
        card.classList.add("ytg-hiding");
      } else {
        thumb.classList.remove("ytg-blur");
        card.classList.remove("ytg-hiding");
      }
    });
  }

  async function loadSettings() {
    try {
      const got = await chrome.storage.local.get(["enabled", "hideBlocked"]);
      if (typeof got.enabled === "boolean") settings.enabled = got.enabled;
      if (typeof got.hideBlocked === "boolean") settings.hideBlocked = got.hideBlocked;
    } catch (_) {}
  }

  /* ── 팝업 / 설정 메시지 ───────────────────────────────────────────── */
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg !== "object") return;
    if (msg.type === "PAGE_STATS") {
      sendResponse({
        ok: true,
        youtube: true,
        stats: { ...pageStats, inflight: 0 },
        settings
      });
      return false;
    }
    if (msg.type === "RESCAN") {
      document.querySelectorAll(CARD_SELECTOR).forEach((c) => { c.dataset.ytgDone = ""; });
      scheduleScan();
      sendResponse({ ok: true });
      return false;
    }
  });

  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      if (changes.enabled) {
        settings.enabled = changes.enabled.newValue !== false;
        applyEnabled();
      }
      if (changes.hideBlocked) {
        settings.hideBlocked = changes.hideBlocked.newValue !== false;
        applyHideBlocked();
      }
    });
  } catch (_) {}

  /* ── 시작 ─────────────────────────────────────────────────────────── */
  document.addEventListener("yt-navigate-finish", () => {
    removeWatchPanel();
    scheduleScan();
  });
  window.addEventListener("popstate", scheduleScan);
  document.addEventListener("spfdone", scheduleScan);

  (async () => {
    await loadSettings();
    if (!settings.enabled) {
      document.documentElement.classList.add("ytg-off");
      return;
    }
    try { scan(document); } catch (_) {}
    mo.observe(document.documentElement, { childList: true, subtree: true });
    setInterval(() => { try { scan(document); } catch (_) {} }, 4000);
  })();
})();
