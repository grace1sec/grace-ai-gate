/* ══════════════════════════════════════════════════════════════════════
   YouTube AI Gate — background service worker (MV3)
   · content script 요청 → https://grace1sec.com/api/gate 호출
   · 동시 3개 제한 큐 + 메모리/ chrome.storage.local 캐시 30분
   · 탭별 차단 수 배지 표시
   ══════════════════════════════════════════════════════════════════════ */

const API = "https://grace1sec.com";
const TTL_MS = 30 * 60 * 1000;          // 판정 캐시 30분
const ERROR_TTL_MS = 3 * 60 * 1000;     // 실패 캐시 3분 (폭주 방지)
const MAX_CONCURRENT = 3;
const CACHE_KEY = "gateCache:v1";
const CACHE_LIMIT = 900;

/* ── 큐 ───────────────────────────────────────────────────────────── */
const waiting = [];
const inflight = new Map(); // id → Promise
let active = 0;

function enqueue(job) {
  return new Promise((resolve) => {
    waiting.push({ job, resolve });
    pump();
  });
}

function pump() {
  while (active < MAX_CONCURRENT && waiting.length) {
    const { job, resolve } = waiting.shift();
    active++;
    job()
      .then(resolve, () => resolve(null))
      .finally(() => {
        active--;
        pump();
      });
  }
}

/* ── 캐시 ─────────────────────────────────────────────────────────── */
const memory = new Map();       // id → { at, data }
let persistTimer = null;

async function loadPersisted() {
  if (memory.size) return;
  try {
    const got = await chrome.storage.local.get(CACHE_KEY);
    const obj = got && got[CACHE_KEY];
    if (obj && typeof obj === "object") {
      const now = Date.now();
      for (const [id, entry] of Object.entries(obj)) {
        if (entry && now - entry.at < TTL_MS) memory.set(id, entry);
      }
    }
  } catch (_) {}
}

function persist() {
  if (persistTimer) return;
  persistTimer = setTimeout(async () => {
    persistTimer = null;
    try {
      const now = Date.now();
      const arr = [...memory.entries()].filter(([, e]) => now - e.at < TTL_MS);
      arr.sort((a, b) => b[1].at - a[1].at);
      const obj = {};
      for (const [id, e] of arr.slice(0, CACHE_LIMIT)) obj[id] = e;
      await chrome.storage.local.set({ [CACHE_KEY]: obj });
    } catch (_) {}
  }, 2000);
}

/* ── 게이트 호출 ─────────────────────────────────────────────────── */
function normalize(id) {
  const m = String(id || "").match(/^(?:https?:\/\/)?(?:www\.)?(?:youtube\.com\/watch\?v=)?([A-Za-z0-9_-]{11})/);
  return m ? m[1] : null;
}

async function fetchGate(id) {
  const url = `${API}/api/gate?url=${encodeURIComponent("https://www.youtube.com/watch?v=" + id)}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 18000);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { accept: "application/json" } });
    const json = await res.json().catch(() => null);
    if (!json) throw new Error("bad_json");
    if (json.ok === false) {
      return {
        ok: false,
        error: json.error || "gate_error",
        message: json.message || "게이트가 응답하지 않았습니다."
      };
    }
    return {
      ok: true,
      id,
      verdict: json.verdict,
      score: json.score,
      summary: json.summary || "",
      verdict_ko: json.verdict_ko || "",
      reasons: (json.reasons || []).slice(0, 4).map((r) => ({
        label: r.label,
        detail: r.detail
      })),
      title: json.video && json.video.title ? json.video.title : "",
      channel: json.video && json.video.channel ? json.video.channel : "",
      partial: !!(json.meta && json.meta.partial),
      play_url: `${API}/?url=${encodeURIComponent("https://www.youtube.com/watch?v=" + id)}`
    };
  } finally {
    clearTimeout(timer);
  }
}

async function getVerdict(rawId, opts = {}) {
  const id = normalize(rawId);
  if (!id) return { ok: false, error: "bad_id" };
  await loadPersisted();

  const hit = memory.get(id);
  if (hit && Date.now() - hit.at < (hit.data.ok ? TTL_MS : ERROR_TTL_MS) && !opts.refresh) {
    return { ...hit.data, cached: true };
  }
  if (inflight.has(id)) return inflight.get(id);

  const p = enqueue(() => fetchGate(id))
    .then((data) => {
      if (!data) {
        data = { ok: false, error: "network", message: "네트워크 오류로 판정하지 못했습니다." };
      }
      memory.set(id, { at: Date.now(), data });
      persist();
      return data;
    })
    .finally(() => inflight.delete(id));

  inflight.set(id, p);
  return p;
}

/* ── 결제·사기 실시간 차단 (일반 웹 보호) ────────────────────────
   · 결제 전 검문 API(/api/gate/pre-pay)에 URL 한 줄만 보냅니다.
   · BLOCK 판정은 통행료가 발생하지 않습니다. 그 외 판정은 무료 체험 3회 후 402.
   · 같은 URL은 10분간 캐시해 서버 호출을 줄입니다. */
const PREPAY_TTL_OK = 10 * 60 * 1000;
const PREPAY_TTL_ERR = 2 * 60 * 1000;
const PREPAY_CACHE_KEY = "prepayCache:v1";
const prepayMemory = new Map();
let prepayPersistTimer = null;

async function loadPrepayCache() {
  if (prepayMemory.size) return;
  try {
    const got = await chrome.storage.local.get(PREPAY_CACHE_KEY);
    const obj = got && got[PREPAY_CACHE_KEY];
    if (obj && typeof obj === "object") {
      const now = Date.now();
      for (const [k, v] of Object.entries(obj)) if (v && now - v.at < PREPAY_TTL_OK) prepayMemory.set(k, v);
    }
  } catch (_) {}
}

function persistPrepay() {
  if (prepayPersistTimer) return;
  prepayPersistTimer = setTimeout(async () => {
    prepayPersistTimer = null;
    try {
      const now = Date.now();
      const arr = [...prepayMemory.entries()].filter(([, v]) => now - v.at < PREPAY_TTL_OK).slice(-300);
      const obj = {};
      for (const [k, v] of arr) obj[k] = v;
      await chrome.storage.local.set({ [PREPAY_CACHE_KEY]: obj });
    } catch (_) {}
  }, 1500);
}

async function prepayCheck(url, opts = {}) {
  let rawand = String(url || "");
  if (!/^https?:\/\//i.test(rawand)) return { ok: false, error: "bad_url" };
  try { const u = new URL(rawand); u.hash = ""; rawand = u.toString(); } catch (_) {}
  let key = rawand;
  try { const u = new URL(rawand); key = u.origin + u.pathname; } catch (_) {}
  await loadPrepayCache();
  const hit = prepayMemory.get(key);
  if (hit && !opts.refresh && Date.now() - hit.at < (hit.data && hit.data.ok ? PREPAY_TTL_OK : PREPAY_TTL_ERR)) {
    return { ...hit.data, cached: true };
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  let data;
  try {
    const res = await fetch(`${API}/api/gate/pre-pay`, {
      method: "POST",
      signal: ctrl.signal,
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ url: rawand, agent_id: "chrome-extension", client: "web", memo: "chrome-extension guard" })
    });
    const json = await res.json().catch(() => null);
    if (!json) throw new Error("bad_json");
    if (json.ok === false) {
      const toll = res.status === 402 || json.error === "TOLL_REQUIRED";
      data = {
        ok: false,
        error: toll ? "toll_required" : (json.error || "gate_error"),
        message: json.message || "정밀 검사를 하지 못했습니다.",
        status: res.status
      };
    } else {
      data = {
        ok: true,
        decision: json.decision,
        decision_ko: json.decision_ko,
        risk_score: json.risk_score,
        hard_block: !!json.hard_block,
        summary: json.summary || "",
        recommended_action: json.recommended_action || "",
        reasons: (json.reasons || []).slice(0, 6).map((r) => ({ label: r.label, detail: r.detail, code: r.code, weight: r.weight })),
        status: res.status,
        at: Date.now()
      };
    }
  } catch (e) {
    data = { ok: false, error: (e && e.name === "AbortError") ? "timeout" : "network", message: String((e && e.message) || e) };
  } finally {
    clearTimeout(timer);
  }

  prepayMemory.set(key, { at: Date.now(), data });
  persistPrepay();
  return data;
}

/* ── 일반 웹 보호 통계 · 탭 배지 ───────────────────────────────── */
async function bumpGuard(msg, sender) {
  try {
    const today = new Date().toISOString().slice(0, 10);
    const got = await chrome.storage.local.get("guardStats:v1");
    const s = got["guardStats:v1"] && got["guardStats:v1"].date === today
      ? got["guardStats:v1"]
      : { date: today, scanned: 0, blocked: 0, warned: 0, hosts: [] };
    if (msg.verdict === "block") {
      s.blocked++;
      const h = String(msg.host || "").slice(0, 80);
      if (h && !s.hosts.includes(h)) s.hosts = [...s.hosts.slice(-19), h];
      const tabId = sender && sender.tab && sender.tab.id;
      if (typeof tabId === "number") {
        chrome.action.setBadgeBackgroundColor({ tabId, color: "#e03a3a" }).catch(() => {});
        chrome.action.setBadgeText({ tabId, text: "차단" }).catch(() => {});
        chrome.action.setBadgeTextColor({ tabId, color: "#ffffff" }).catch(() => {});
      }
    } else if (msg.verdict === "warn") {
      s.warned++;
    }
    s.scanned++;
    await chrome.storage.local.set({ "guardStats:v1": s });
  } catch (_) {}
}

/* ════════════════════════════════════════════════════════════════ */


/* ── 통계 ─────────────────────────────────────────────────────────── */
async function bumpStats(result) {
  if (!result || !result.ok) return;
  try {
    const today = new Date().toISOString().slice(0, 10);
    const got = await chrome.storage.local.get("stats:v1");
    const s = got["stats:v1"] && got["stats:v1"].date === today
      ? got["stats:v1"]
      : { date: today, checked: 0, pass: 0, caution: 0, block: 0 };
    s.checked++;
    if (result.verdict === "PASS") s.pass++;
    else if (result.verdict === "CAUTION") s.caution++;
    else if (result.verdict === "BLOCK") s.block++;
    await chrome.storage.local.set({ "stats:v1": s });
  } catch (_) {}
}

/* ── 메시지 ───────────────────────────────────────────────────────── */
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== "object") return;

  if (msg.type === "GATE_VIDEO") {
    getVerdict(msg.id, { refresh: !!msg.refresh })
      .then(async (r) => {
        await bumpStats(r);
        sendResponse(r);
      })
      .catch((e) => sendResponse({ ok: false, error: "internal", message: String(e && e.message || e) }));
    return true;
  }

  if (msg.type === "PREPAY_CHECK") {
    prepayCheck(msg.url, { refresh: !!msg.refresh })
      .then((r) => sendResponse(r))
      .catch((e) => sendResponse({ ok: false, error: "internal", message: String((e && e.message) || e) }));
    return true;
  }

  if (msg.type === "GUARD_EVENT") {
    bumpGuard(msg, sender).then(() => sendResponse({ ok: true })).catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (msg.type === "GUARD_CLEAR_CACHE") {
    prepayMemory.clear();
    chrome.storage.local.remove(PREPAY_CACHE_KEY).catch(() => {});
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === "TAB_STATS") {
    const tabId = sender.tab && sender.tab.id;
    if (typeof tabId === "number") {
      const n = Number(msg.block) || 0;
      chrome.action.setBadgeBackgroundColor({ tabId, color: "#e03a3a" }).catch(() => {});
      chrome.action.setBadgeText({ tabId, text: n > 0 ? String(n) : "" }).catch(() => {});
      if (n > 0) chrome.action.setBadgeTextColor({ tabId, color: "#ffffff" }).catch(() => {});
    }
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === "OPEN_GATE") {
    const target = msg.url || "https://www.youtube.com";
    chrome.tabs.create({ url: `${API}/?url=${encodeURIComponent(target)}` });
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === "CLEAR_CACHE") {
    memory.clear();
    chrome.storage.local.remove(CACHE_KEY).catch(() => {});
    sendResponse({ ok: true });
    return false;
  }
});

chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.status === "loading" && info.url && !info.url.startsWith("https://www.youtube.com/")) {
    chrome.action.setBadgeText({ tabId, text: "" }).catch(() => {});
  }
});

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.get(["enabled", "hideBlocked", "guardEnabled", "guardAutoBlock"]).then((got) => {
    const set = {};
    if (typeof got.enabled !== "boolean") set.enabled = true;
    if (typeof got.hideBlocked !== "boolean") set.hideBlocked = true;
    if (typeof got.guardEnabled !== "boolean") set.guardEnabled = true;
    if (typeof got.guardAutoBlock !== "boolean") set.guardAutoBlock = true;
    if (Object.keys(set).length) chrome.storage.local.set(set);
  }).catch(() => {});
});
