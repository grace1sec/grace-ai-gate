/* ══════════════════════════════════════════════════════════════════════
   AI Gate — popup
   · 일반 웹: 지금 페이지 판정 · 정밀 검사(AI Gate) · 오늘 차단 기록
   · 유튜브: 썸네일 배지 설정 · 현재 페이지 검사 수
   ══════════════════════════════════════════════════════════════════════ */

const API = "https://grace1sec.com";
const $ = (s) => document.querySelector(s);

const ui = {
  enabled: $("#enabled"),
  hideBlocked: $("#hideBlocked"),
  guardEnabled: $("#guardEnabled"),
  guardHost: $("#guardHost"),
  guardVerdict: $("#guardVerdict"),
  guardReasons: $("#guardReasons"),
  guardServer: $("#guardServer"),
  guardStats: $("#guardStats"),
  guardCheck: $("#guardCheck"),
  guardShow: $("#guardShow"),
  pageStats: $("#pageStats"),
  openGate: $("#openGate"),
  rescan: $("#rescan"),
  tabNote: $("#tabNote"),
  dayStats: $("#dayStats"),
  version: $("#version")
};

let currentTab = null;

const VERDICT_KO = { BLOCK: "BLOCK · 결제·송금 중단 권고", WARN: "주의 · 결제 전 확인 필요", PASS: "통과 · 뚜렷한 위험 신호 없음" };

async function getSettings() {
  const got = await chrome.storage.local.get(["enabled", "hideBlocked", "guardEnabled", "guardAutoBlock"]);
  return {
    enabled: got.enabled !== false,
    hideBlocked: got.hideBlocked !== false,
    guardEnabled: got.guardEnabled !== false,
    guardAutoBlock: got.guardAutoBlock !== false
  };
}

async function setSetting(key, value) {
  await chrome.storage.local.set({ [key]: value });
}

function sendToTab(tabId, msg) {
  return new Promise((resolve) => {
    try {
      chrome.tabs.sendMessage(tabId, msg, (res) => {
        if (chrome.runtime.lastError) return resolve(null);
        resolve(res || null);
      });
    } catch (_) {
      resolve(null);
    }
  });
}

function parseUrl(url) {
  try { return new URL(url); } catch (_) { return null; }
}

function isYouTube(url) {
  const u = parseUrl(url);
  return !!u && /(^|\.)youtube\.com$/.test(u.hostname);
}

function isWeb(url) {
  const u = parseUrl(url);
  return !!u && /^https?:$/.test(u.protocol);
}

async function activeTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return tabs && tabs[0] ? tabs[0] : null;
}

/* ── 일반 웹 판정 표시 ──────────────────────────────────────────── */
function paintGuardVerdict(st) {
  const v = st && st.verdict ? st.verdict : "UNKNOWN";
  ui.guardVerdict.className = "verdict " + (v === "BLOCK" ? "block" : v === "WARN" ? "warn" : v === "PASS" ? "pass" : "unknown");
  if (!st || st.ok === false) {
    ui.guardVerdict.textContent = "이 페이지는 검사할 수 없습니다 (크롬 내부 페이지)";
    ui.guardReasons.innerHTML = "";
    ui.guardServer.textContent = "";
    return;
  }
  if (v === "BLOCK") ui.guardVerdict.textContent = "🚨 " + VERDICT_KO.BLOCK;
  else if (v === "WARN") ui.guardVerdict.textContent = "⚠️ " + VERDICT_KO.WARN;
  else if (v === "PASS") ui.guardVerdict.textContent = "✅ " + VERDICT_KO.PASS;
  else ui.guardVerdict.textContent = "아직 검사하지 않았습니다";

  if (st.trusted && v !== "BLOCK") {
    ui.guardServer.textContent = "뉴스·공공·포털 등 신뢰 도메인은 자동 차단에서 제외합니다. 필요하면 정밀 검사로 확인하세요.";
  }

  ui.guardReasons.innerHTML = (st.reasons || []).slice(0, 4).map((r) =>
    `<div class="reason"><b>${esc(r.label)}</b>${r.sample ? `<span>“${esc(r.sample)}”</span>` : ""}</div>`
  ).join("");

  if (st.server) {
    const s = st.server;
    if (s.ok === false) ui.guardServer.textContent = s.error === "toll_required" ? "서버 정밀 검사 무료 횟수를 모두 사용했습니다." : `서버 확인 실패 (${s.error || "오류"})`;
    else ui.guardServer.textContent = `AI Gate 서버: ${s.decision || "-"} · 위험도 ${s.risk_score != null ? s.risk_score : "-"}/100`;
  }
}

const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

async function renderGuard() {
  currentTab = await activeTab();
  const url = currentTab && currentTab.url ? currentTab.url : "";
  const u = parseUrl(url);
  ui.guardHost.textContent = u ? (/^https?:$/.test(u.protocol) ? u.hostname : "브라우저 내부 페이지") : "";
  ui.guardCheck.disabled = !isWeb(url);
  ui.guardShow.disabled = !isWeb(url);

  if (!isWeb(url)) {
    paintGuardVerdict({ ok: false });
    return;
  }
  const st = await sendToTab(currentTab.id, { type: "GUARD_STATUS" });
  paintGuardVerdict(st);
  if (!st) {
    ui.guardVerdict.className = "verdict unknown";
    ui.guardVerdict.textContent = "이 페이지는 새로고침하면 검사됩니다";
  }
}

async function renderGuardStats() {
  const got = await chrome.storage.local.get("guardStats:v1");
  const s = got["guardStats:v1"];
  const today = new Date().toISOString().slice(0, 10);
  if (!s || s.date !== today) { ui.guardStats.textContent = "오늘 차단 기록 없음"; return; }
  ui.guardStats.innerHTML =
    `감지 <b>${s.scanned || 0}</b> · 차단 <b class="b">${s.blocked || 0}</b> · 주의 <b class="c">${s.warned || 0}</b>` +
    (s.hosts && s.hosts.length ? `<div class="hosts">최근: ${s.hosts.slice(-3).map(esc).join(", ")}</div>` : "");
}

/* ── 유튜브 통계 ───────────────────────────────────────────────── */
async function renderPageStats() {
  const tab = currentTab || (await activeTab());
  const url = tab && tab.url ? tab.url : "";
  const onYouTube = isYouTube(url);

  ui.rescan.disabled = !onYouTube;

  if (!onYouTube) {
    ui.pageStats.textContent = "유튜브 페이지에서 열면 이 화면 검사 수가 표시됩니다.";
    ui.tabNote.textContent = "지금 탭: 유튜브 아님";
    return;
  }

  ui.tabNote.textContent = "지금 탭: YouTube";
  const res = await sendToTab(tab.id, { type: "PAGE_STATS" });
  if (!res || !res.ok) {
    ui.pageStats.textContent = "이 페이지는 새로고침하면 배지가 붙습니다.";
    return;
  }
  const s = res.stats || {};
  ui.pageStats.innerHTML =
    `<b>${s.checked || 0}</b>개 검사 · <span class="b">차단 ${s.block || 0}</span> · ` +
    `<span class="c">주의 ${s.caution || 0}</span> · <span class="p">통과 ${s.pass || 0}</span>` +
    (s.pending ? ` · 확인 중 ${s.pending}` : "");
}

async function renderDayStats() {
  const got = await chrome.storage.local.get("stats:v1");
  const s = got["stats:v1"];
  const today = new Date().toISOString().slice(0, 10);
  if (!s || s.date !== today) {
    ui.dayStats.textContent = "오늘 검사 기록 없음";
    return;
  }
  ui.dayStats.innerHTML =
    `오늘 <b>${s.checked}</b>개 검사 · 차단 <b class="b">${s.block}</b> · 주의 ${s.caution} · 통과 ${s.pass}`;
}

async function init() {
  const st = await getSettings();
  ui.enabled.checked = st.enabled;
  ui.hideBlocked.checked = st.hideBlocked;
  ui.hideBlocked.disabled = !st.enabled;
  ui.guardEnabled.checked = st.guardEnabled;

  ui.enabled.addEventListener("change", async () => {
    await setSetting("enabled", ui.enabled.checked);
    ui.hideBlocked.disabled = !ui.enabled.checked;
    setTimeout(renderPageStats, 400);
  });

  ui.hideBlocked.addEventListener("change", async () => {
    await setSetting("hideBlocked", ui.hideBlocked.checked);
    setTimeout(renderPageStats, 400);
  });

  ui.guardEnabled.addEventListener("change", async () => {
    await setSetting("guardEnabled", ui.guardEnabled.checked);
    setTimeout(renderGuard, 400);
  });

  ui.guardCheck.addEventListener("click", async () => {
    const tab = currentTab || (await activeTab());
    if (!tab) return;
    ui.guardCheck.disabled = true;
    ui.guardCheck.textContent = "정밀 검사 중… (최대 20초)";
    const res = await sendToTab(tab.id, { type: "GUARD_SERVER_CHECK" });
    ui.guardCheck.disabled = false;
    ui.guardCheck.textContent = "🔎 이 페이지 정밀 검사 (AI Gate)";
    if (res && res.result) {
      const r = res.result;
      if (r.ok === false) {
        ui.guardServer.textContent = r.error === "toll_required"
          ? "서버 정밀 검사 무료 횟수를 모두 사용했습니다. 브라우저 안 판정을 그대로 씁니다."
          : `서버 정밀 검사 실패 (${r.error || "오류"})`;
      } else {
        ui.guardServer.textContent = `AI Gate 서버 정밀 검사: ${r.decision} · 위험도 ${r.risk_score}/100 · ${(r.reasons || []).length}건 근거`;
        if (r.decision && r.decision !== "BLOCK") {
          ui.guardVerdict.className = "verdict " + (r.decision === "WARN" ? "warn" : "pass");
          ui.guardVerdict.textContent = (r.decision === "WARN" ? "⚠️ " : "✅ ") + (VERDICT_KO[r.decision] || r.decision);
        }
      }
    } else if (!res) {
      ui.guardServer.textContent = "이 페이지에서는 검사를 실행할 수 없습니다. 새로고침 후 다시 시도하세요.";
    }
    renderGuardStats();
  });

  ui.guardShow.addEventListener("click", async () => {
    const tab = currentTab || (await activeTab());
    if (!tab) return;
    await sendToTab(tab.id, { type: "GUARD_SHOW" });
    window.close();
  });

  ui.openGate.addEventListener("click", async () => {
    const tab = currentTab || (await activeTab());
    const url = tab && tab.url ? tab.url : API;
    const target = isYouTube(url) || isWeb(url) && !/^chrome/.test(url) ? url : API;
    await chrome.tabs.create({ url: `${API}/?url=${encodeURIComponent(target)}` });
    window.close();
  });

  ui.rescan.addEventListener("click", async () => {
    const tab = currentTab || (await activeTab());
    if (!tab) return;
    await sendToTab(tab.id, { type: "RESCAN" });
    ui.rescan.textContent = "다시 검사 중…";
    setTimeout(async () => {
      ui.rescan.textContent = "유튜브 이 페이지 다시 검사";
      renderPageStats();
    }, 1200);
  });

  const manifest = chrome.runtime.getManifest();
  ui.version.textContent = `v${manifest.version}`;

  await renderGuard();
  await renderGuardStats();
  await renderPageStats();
  await renderDayStats();
}

init();
