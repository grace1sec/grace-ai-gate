/* ══════════════════════════════════════════════════════════════════════
   AI Gate — 일반 웹 결제·도박·사기 실시간 차단 (content script)
   ──────────────────────────────────────────────────────────────────────
   · 유튜브가 아닌 모든 웹페이지에서 동작합니다(유튜브는 content.js 담당).
   · 페이지 텍스트·주소에서 불법 도박 / 성매매 / 현금입금 사기 신호를
     브라우저 안에서 먼저 판정합니다(네트워크 없이 즉시 · 본문은 밖으로 보내지 않음).
   · BLOCK 이면 화면 전체에 차단 경고 오버레이, WARN 이면 상단 배너.
   · 사용자가 팝업에서 '정밀 검사'를 누르거나 로컬 판정이 BLOCK 일 때만
     AI Gate 서버(/api/gate/pre-pay)에 URL 한 줄을 보내 교차 확인합니다.
   · 판정은 참고용입니다. 결제·송금 여부는 사용자가 정합니다.
   ══════════════════════════════════════════════════════════════════════ */
(() => {
  if (window.__AIGATE_GUARD__) return;
  window.__AIGATE_GUARD__ = true;

  const API = "https://grace1sec.com";
  const TEXT_CAP = 24000;
  const DISMISS_KEY = "aigate:dismissed:";

  const settings = { enabled: true, autoBlock: true };
  let last = null;                 // 마지막 판정 { verdict, score, reasons, host, at }
  let overlayEl = null;            // shadow host
  let bannerEl = null;
  let scanTimer = null;
  let lastScanAt = 0;
  let lastLen = -1;
  let navigatedHref = location.href;
  let serverNote = null;
  let evaluatedKey = null;

  /* ── 신뢰 도메인 (자동 차단 제외 · 수동 검사는 그대로) ──────────────
     뉴스·공공기관·포털·주요 쇼핑몰은 도박 단속 기사나 정상 결제 안내가
     많아 자동 차단에서 뺍니다. 필요하면 팝업의 '정밀 검사'로 확인합니다. */
  const TRUSTED_SUFFIX = [
    ".go.kr", ".or.kr", ".ac.kr", ".gov", ".gov.uk", ".edu", ".europa.eu", ".mil",
    ".naver.com", ".naver.net", ".daum.net", ".kakao.com", ".kakaocorp.com",
    ".google.com", ".google.co.kr", ".nate.com", ".zum.com", ".tistory.com",
    ".kbs.co.kr", ".imbc.com", ".sbs.co.kr", ".jtbc.co.kr", ".ytn.co.kr",
    ".yna.co.kr", ".yonhapnews.co.kr", ".newsis.com", ".news1.kr", ".hankyung.com",
    ".chosun.com", ".joongang.co.kr", ".donga.com", ".hani.co.kr", ".ohmynews.com",
    ".mk.co.kr", ".sedaily.com", ".etnews.com", ".zdnet.co.kr", ".bloter.net",
    ".reuters.com", ".apnews.com", ".bbc.com", ".bbc.co.uk", ".cnn.com",
    ".nytimes.com", ".washingtonpost.com", ".theguardian.com", ".bloomberg.com",
    ".coupang.com", ".11st.co.kr", ".gmarket.co.kr", ".auction.co.kr", ".ssg.com",
    ".lotteon.com", ".musinsa.com", ".oliveyoung.co.kr", ".daangn.com",
    ".kbstar.com", ".shinhan.com", ".wooribank.com", ".hanabank.com", ".nonghyup.com",
    ".ibk.co.kr", ".toss.im", ".kakaopay.com", ".naverpay.com", ".payco.com",
    ".github.com", ".notion.so", ".notion.site", ".wikipedia.org", ".namu.wiki",
    ".instagram.com", ".facebook.com", ".x.com", ".threads.net", ".linkedin.com",
    ".openai.com", ".apple.com", ".microsoft.com", ".samsung.com", ".anthropic.com"
  ];
  const TRUSTED_EXACT = [
    "naver.com", "daum.net", "kakao.com", "google.com", "youtube.com", "nate.com",
    "coupang.com", "tistory.com", "github.com", "wikipedia.org", "namu.wiki",
    "instagram.com", "facebook.com", "x.com", "apple.com", "microsoft.com"
  ];

  function isTrustedHost(host) {
    const h = String(host || "").toLowerCase();
    if (!h) return false;
    if (TRUSTED_EXACT.includes(h)) return true;
    return TRUSTED_SUFFIX.some((s) => h === s.slice(1) || h.endsWith(s));
  }

  /* 우리 게이트 사이트: 데모(/gate-test)만 검사하고 나머지는 제외 */
  const OWN_HOSTS = ["grace1sec.com", "grace1sec.kr"];
  function isOwnHost(host) {
    const h = String(host || "").toLowerCase().replace(/^www\./, "");
    return OWN_HOSTS.includes(h);
  }
  function isOwnSite(host, path) {
    if (!isOwnHost(host)) return false;
    return !String(path || "/").startsWith("/gate-test");
  }

  /* ── 규칙 ─────────────────────────────────────────────────────────
     strong = 단독으로도 차단 근거 · w = 위험 가중치 */
  const GAMBLE_RULES = [
    { re: /(먹튀\s*(검증|제보|신고|없는)|안전\s*놀이터|메이저\s*놀이터|보증\s*놀이터)/, w: 16, strong: true, label: "먹튀검증·안전놀이터 홍보" },
    { re: /(첫\s*충|매\s*충|꽁\s*머니|보너스\s*머니|(입금|충전)\s*(액|금액)?\s*(대비|의)?\s*\d{1,3}\s*%\s*(보너스|추가\s*지급|매칭))/, w: 16, strong: true, label: "충전 보너스·꽁머니 유인" },
    { re: /(파워\s*볼|파워\s*사다리|사다리\s*(게임|토토|사이트)|스피드\s*키노|네임드\s*사다리)/, w: 13, strong: true, label: "파워볼·사다리 도박 게임" },
    { re: /(온라인\s*카지노|카지노\s*사이트|라이브\s*카지노|실시간\s*카지노|실시간\s*바카라|바카라\s*사이트|슬롯\s*사이트|(우리|제왕|더킹|썬시티|코인|007|샌즈|톡|허니)\s*카지노)/, w: 13, strong: true, label: "카지노 사이트" },
    { re: /(토토\s*사이트|사설\s*토토|배당\s*사이트|단폴|다폴|양방\s*배팅|핸디캡\s*(배팅|토토))/, w: 12, strong: true, label: "스포츠 도박·배팅" },
    { re: /(충전\s*(전용\s*)?계좌|환전\s*계좌|출금\s*신청|입금\s*신청|충전\s*신청|환전\s*신청|입금\s*후\s*(충전|환전))/, w: 14, strong: true, label: "충전·환전 계좌 안내" },
    { re: /(총판\s*모집|하부\s*총판|사이트\s*임대\s*분양|에이전트\s*모집)/, w: 12, strong: true, label: "총판 모집" },
    { re: /((가입|추천|보너스)\s*코드\s*[:：]?\s*[A-Za-z0-9]{2,})/, w: 12, strong: true, label: "가입코드 유인" },
    { re: /(롤링\s*\d{1,3}\s*%|페이백\s*\d)/, w: 12, strong: true, label: "도박 정산(롤링·페이백)" },
    { re: /((24\s*시간|연중\s*무휴|24h)\s*(환전|출금|충전|입금|고객\s*센터))/i, w: 10, strong: false, label: "24시간 환전·출금 안내" },
    { re: /(바카라|카지노|슬롯\s*머신|스포츠\s*토토|토토|배팅)/, w: 6, strong: false, label: "도박 관련 용어" }
  ];

  const PAY_RULES = [
    { re: /(재\s*입금|오\s*입금|이중\s*입금|잘못\s*(보내|입금|송금)|다시\s*(보내|입금|송금)\s*(주시면|하시면|해\s*주))/, w: 22, strong: true, label: "재입금·오입금 요구" },
    { re: /((기존|이전|먼저)\s*(건|주문|결제|송금|입금)\s*(은|는)?\s*.{0,12}환불|환불\s*(해\s*드리|처리\s*해\s*드리|보장)|차액\s*(은|는)?\s*환불|입금\s*(후|하면)\s*.{0,10}환불)/, w: 20, strong: true, label: "환불 미끼" },
    { re: /((수수료|세금|관세|통관비|보증금|예치금|담보금)\s*(를|을|은|는|가)?\s*(먼저|선\s*입금|입금\s*(후|하시면|해야)))/, w: 18, strong: true, label: "수수료·보증금 선입금" },
    { re: /((문화\s*상품권|해피\s*머니|구글\s*기프트\s*카드|기프트\s*카드|상품권)\s*(으로|로)\s*(결제|송금|보내|전달|입금)|상품권\s*(번호|핀\s*번호)\s*(를|을)?\s*(알려|보내|전달|입력|불러)|(결제|입금)\s*(는|은)?\s*[^.\n]{0,12}(문화\s*상품권|해피\s*머니|기프트\s*카드))/, w: 28, strong: true, label: "상품권·기프트카드 결제 요구" },
    { re: /((USDT|테더|비트코인|BTC|ETH|이더리움|지갑\s*주소)\s*(로|으로)?\s*(송금|전송|입금))/i, w: 28, strong: true, label: "가상자산 지갑 송금 요구" },
    { re: /(안전\s*결제\s*(링크|페이지|로\s*(진행|결제)|사이트)|에스크로\s*링크)/, w: 18, strong: true, label: "'안전결제' 링크 유인" },
    { re: /(안전\s*계좌|보호\s*계좌|금융\s*사고\s*방지\s*계좌)/, w: 24, strong: true, label: "'안전계좌' 이체 유인" },
    { re: /((검찰|경찰|금융감독원|법원|은행)\s*(수사관|직원|담당자|공식)?\s*[^.\n]{0,16}(출금\s*시도|계좌\s*동결|압류|영장|본인\s*확인\s*필요)|계좌에서\s*[^\n]{0,20}(출금|송금)\s*시도가\s*확인)/, w: 20, strong: true, label: "수사기관·은행 사칭 협박" },
    { re: /(카드\s*(결제)?\s*(불가|안\s*됩|안됨|지원하지\s*않|받지\s*않)|무통장\s*(입금)?\s*(만|전용|으로만))/, w: 12, strong: true, label: "카드결제 차단·무통장 전용" },
    { re: /(개인\s*계좌|예금주\s*[:：]?\s*[가-힣]{2,4}|계좌\s*번호\s*[:：]?\s*\d{3,6}[- ]?\d{2,6}[- ]?\d{3,8})/, w: 8, strong: false, label: "개인 계좌 송금" },
    { re: /(아래\s*계좌로\s*(입금|송금)|계좌로\s*(입금|송금)\s*(하시면|해\s*주시면)|송금\s*(후|하시면)\s*(캡처|스크린샷|연락))/, w: 12, strong: false, label: "입금·송금 절차 안내" },
    { re: /(텔레그램|t\.me\/)[^\n]{0,24}(고객\s*센터|입금|충전|환전|상담)/, w: 12, strong: false, label: "텔레그램 고객센터 유인" },
    { re: /(오늘\s*(만|까지)|마감\s*임박|선착순|한정\s*수량|지금\s*바로\s*입금|24시간\s*내\s*입금)/, w: 4, strong: false, label: "시간 압박" },
    { re: /((\d{2,3})\s*%\s*(할인|세일)|급처|초특가|반값|정가\s*대비)/, w: 4, strong: false, label: "과도한 할인·급처" }
  ];

  const ILLEGAL_RULES = [
    { re: /(성\s*매매\s*(알선|사이트|업소|예약|광고|문의)|조건\s*만남|오피\s*(녀|촌|정보|주소|사이트|예약|업소)|키스\s*방|출장\s*(안마|마사지)\s*(예약|가능|가격)|원조\s*교제|섹스\s*알바|성\s*착취|인신\s*매매)/, w: 100, strong: true, label: "불법 성매매·성착취·인신매매" }
  ];

  const COUNTER_WORDS = /(경고|예방|단속|적발|피해|신고|처벌|캠페인|치유|상담|금지)/g;

  function collect(text) {
    const hits = [];
    for (const r of GAMBLE_RULES) {
      const m = text.match(r.re);
      if (m) hits.push({ kind: "gamble", w: r.w, strong: r.strong, label: r.label, sample: clean(m[0]) });
    }
    for (const r of PAY_RULES) {
      const m = text.match(r.re);
      if (m) hits.push({ kind: "pay", w: r.w, strong: r.strong, label: r.label, sample: clean(m[0]) });
    }
    for (const r of ILLEGAL_RULES) {
      const m = text.match(r.re);
      if (m) hits.push({ kind: "illegal", w: r.w, strong: true, label: r.label, sample: clean(m[0]) });
    }
    return hits;
  }

  const clean = (s) => String(s).replace(/\s+/g, " ").trim().slice(0, 42);

  function analyze(text, host, path) {
    const trusted = isTrustedHost(host) || isOwnSite(host, path);
    const hits = collect(text);
    const gamble = hits.filter((h) => h.kind === "gamble");
    const pay = hits.filter((h) => h.kind === "pay");
    const illegal = hits.filter((h) => h.kind === "illegal");
    const gScore = gamble.reduce((a, h) => a + h.w, 0);
    const pScore = pay.reduce((a, h) => a + h.w, 0);
    const counterWords = (text.match(COUNTER_WORDS) || []).length;
    const strongPay = pay.filter((h) => h.strong).length;

    /* 경고·예방 기사가 도박 단어를 인용한 경우: 유인 문구가 없으면 자동 차단 제외 */
    const citeLike = counterWords >= 3 && strongPay === 0 && gScore < 34;

    const gambleBlock = gScore >= 12 && gamble.some((h) => h.strong) && !citeLike;
    const payBlock = (pScore >= 18 && strongPay >= 1) || (strongPay >= 2 && pScore >= 24);
    const illegalBlock = illegal.length > 0;

    let verdict = "PASS";
    if (gambleBlock || payBlock || illegalBlock) verdict = "BLOCK";
    else if (gScore >= 6 || pScore >= 10) verdict = "WARN";

    const reasons = hits
      .filter((h) => h.w >= 8 || h.kind === "illegal")
      .sort((a, b) => b.w - a.w)
      .slice(0, 6)
      .map((h) => ({ label: h.label, sample: h.sample, weight: h.w }));

    return {
      verdict, trusted, citeLike,
      score: Math.min(100, gScore + pScore),
      reasons,
      stats: { gScore, pScore, counterWords }
    };
  }

  /* ── 페이지 텍스트 ──────────────────────────────────────────────── */
  function pageText() {
    const parts = [document.title || ""];
    const desc = document.querySelector('meta[name="description"]');
    if (desc) parts.push(desc.getAttribute("content") || "");
    let body = "";
    try { body = document.body ? document.body.innerText || "" : ""; } catch (_) {}
    if (!body) {
      try { body = document.documentElement ? document.documentElement.textContent || "" : ""; } catch (_) {}
    }
    parts.push(body.slice(0, TEXT_CAP));
    return parts.join("\n").slice(0, TEXT_CAP + 2000);
  }

  /* ── 오버레이 (Shadow DOM) ──────────────────────────────────────── */
  function ensureHost() {
    if (overlayEl && overlayEl.isConnected) return overlayEl;
    overlayEl = document.createElement("div");
    overlayEl.setAttribute("data-aigate-guard", "1");
    overlayEl.style.setProperty("all", "initial", "important");
    overlayEl.style.setProperty("position", "fixed", "important");
    overlayEl.style.setProperty("inset", "0", "important");
    overlayEl.style.setProperty("z-index", "2147483646", "important");
    overlayEl.style.setProperty("display", "block", "important");
    (document.body || document.documentElement).appendChild(overlayEl);
    return overlayEl;
  }

  const OVERLAY_CSS = `
  :host{all:initial}
  *{box-sizing:border-box;margin:0;padding:0;font-family:-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Malgun Gothic",system-ui,sans-serif}
  .wrap{position:fixed;inset:0;display:grid;place-items:center;padding:18px;background:rgba(7,10,15,.88);backdrop-filter:blur(3px)}
  .strip{position:fixed;left:0;right:0;top:0;background:#c1121f;color:#fff;font-weight:800;font-size:14px;letter-spacing:-.2px;padding:11px 16px;text-align:center;box-shadow:0 2px 14px rgba(0,0,0,.5)}
  .card{width:min(560px,94vw);max-height:86vh;overflow:auto;background:#12151c;border:1.5px solid #ff5f6d;border-radius:16px;box-shadow:0 22px 60px rgba(0,0,0,.6);color:#eef1f6;padding:20px 20px 16px}
  .top{display:flex;gap:10px;align-items:center;margin-bottom:10px}
  .icon{width:40px;height:40px;border-radius:12px;display:grid;place-items:center;font-size:21px;background:rgba(255,95,109,.14);border:1px solid rgba(255,95,109,.4);flex:0 0 auto}
  h1{font-size:17px;line-height:1.3;letter-spacing:-.3px}
  .host{color:#ff9aa2;font-size:12px;font-weight:700;margin-top:2px;word-break:break-all}
  .lead{font-size:13.5px;color:#d7deea;line-height:1.55;margin:8px 0 12px}
  .tag{display:inline-block;font-size:11px;font-weight:800;padding:3px 8px;border-radius:7px;margin:0 0 10px}
  .tag.block{background:rgba(255,95,109,.16);color:#ff9aa2;border:1px solid rgba(255,95,109,.4)}
  .tag.trusted{background:rgba(255,196,77,.14);color:#ffd36a;border:1px solid rgba(255,196,77,.35)}
  ul{list-style:none;display:grid;gap:6px;margin:0 0 14px}
  li{font-size:12.5px;line-height:1.45;color:#c8d2e2;background:#181d27;border:1px solid #262e3b;border-radius:10px;padding:8px 10px}
  li b{color:#fff;font-weight:700}
  li span{color:#8a95a8;font-size:11.5px;display:block;margin-top:2px}
  .srv{font-size:11.5px;color:#8a95a8;border-top:1px dashed #262e3b;padding-top:9px;margin-bottom:12px}
  .btns{display:grid;gap:7px}
  button{font:inherit;font-size:13px;font-weight:800;border-radius:11px;padding:11px 14px;cursor:pointer;border:1px solid transparent}
  .b1{background:linear-gradient(135deg,#2fbf71,#1f9e5c);color:#04130a}
  .b1:hover{filter:brightness(1.06)}
  .b2{background:#1b1f27;color:#dfe6f2;border-color:#2a303b}
  .b2:hover{background:#232936}
  .b3{background:transparent;color:#8a95a8;border-color:#2a303b;font-weight:600;font-size:12px}
  .b3:hover{color:#c8d2e2}
  .foot{margin-top:12px;font-size:10.5px;color:#6b7688;line-height:1.5}
  .foot a{color:#6ea8fe;text-decoration:none;word-break:break-all}
  `;

  const sheetCache = { sheet: null };
  function applySheet(root) {
    if (sheetCache.sheet === null) {
      try {
        sheetCache.sheet = new CSSStyleSheet();
        sheetCache.sheet.replaceSync(OVERLAY_CSS);
      } catch (_) { sheetCache.sheet = false; }
    }
    if (sheetCache.sheet) {
      try { root.adoptedStyleSheets = [sheetCache.sheet]; return ""; } catch (_) {}
    }
    return `<style>${OVERLAY_CSS}</style>`;
  }

  function renderOverlay(data, opts = {}) {
    const host = ensureHost();
    const root = host.shadowRoot || host.attachShadow({ mode: "open" });
    const styleTag = applySheet(root);
    const verdictTag = data.trusted && data.verdict === "BLOCK" && !opts.force
      ? '<span class="tag trusted">신뢰 도메인이지만 강한 위험 신호가 있습니다</span>'
      : '<span class="tag block">BLOCK · 결제·송금 중단 권고</span>';
    const reasons = (data.reasons || []).slice(0, 6).map((r) =>
      `<li><b>${esc(r.label)}</b>${r.sample ? `<span>페이지 문구: “${esc(r.sample)}”</span>` : ""}</li>`
    ).join("");
    const detailUrl = `${API}/?url=${encodeURIComponent(locationhref())}`;
    root.innerHTML = `
      ${styleTag}
      <div class="wrap">
        <div class="strip">🚨 불법 도박/사기 결제 위험 차단 — 송금·결제를 중단하세요</div>
        <div class="card" role="alertdialog" aria-label="불법 도박·사기 결제 위험 차단">
          <div class="top">
            <div class="icon">🚨</div>
            <div>
              <h1>이 페이지는 결제하면 안 되는 신호가 있습니다</h1>
              <div class="host">${esc(location.host || "")}${esc(location.pathname || "").slice(0, 60)}</div>
            </div>
          </div>
          ${verdictTag}
          <p class="lead">페이지 본문에서 <b>도박 충전·환전·현금입금 사기</b>로 이어지는 문구가 확인됐습니다.
             계좌 송금·상품권·가상자산으로 돈을 보내면 되돌릴 수 없습니다.</p>
          <ul>${reasons || "<li><b>위험 문구가 감지되었습니다</b></li>"}</ul>
          <div class="srv" id="srv">${serverNote ? esc(serverNote) : "AI Gate 정밀 검사로 교차 확인 중…"}</div>
          <div class="btns">
            <button class="b1" id="stop">결제·송금 중단하고 이 페이지 닫기</button>
            <button class="b2" id="detail">차단 사유 자세히 (AI Gate에서 정밀 검사)</button>
            <button class="b3" id="go">위험을 확인했고, 그래도 계속 보기</button>
          </div>
          <div class="foot">
            AI Gate — 판정은 참고용입니다. 최종 판단은 직접 하세요.<br>
            이미 보냈다면 즉시 112(경찰) · 1332(금융감독원)에 지급정지를 요청하세요.
            도박 문제 상담 1336 · <a href="${esc(detailUrl)}" target="_blank" rel="noopener">${esc(API)}</a>
          </div>
        </div>
      </div>`;

    const $ = (id) => root.getElementById(id);
    $("stop").addEventListener("click", (e) => {
      e.preventDefault(); e.stopPropagation();
      dismiss(data);
      try { window.close(); } catch (_) {}
      setTimeout(() => { try { location.replace("about:blank"); } catch (_) {} }, 60);
    });
    $("detail").addEventListener("click", (e) => {
      e.preventDefault(); e.stopPropagation();
      try { window.open(detailUrl, "_blank", "noopener"); } catch (_) { location.href = detailUrl; }
    });
    $("go").addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); dismiss(data); });
  }

  function setServerNote(text) {
    serverNote = text;
    if (!overlayEl || !overlayEl.shadowRoot) return;
    const el = overlayEl.shadowRoot.getElementById("srv");
    if (el) el.textContent = text;
  }

  function dismiss(data) {
    try { sessionStorage.setItem(DISMISS_KEY + (location.host || ""), "1"); } catch (_) {}
    removeOverlay();
  }

  function removeOverlay() {
    if (overlayEl) { overlayEl.remove(); overlayEl = null; }
  }

  function renderBanner(data) {
    removeBanner();
    const host = document.createElement("div");
    host.setAttribute("data-aigate-banner", "1");
    host.style.setProperty("all", "initial", "important");
    host.style.setProperty("position", "fixed", "important");
    host.style.setProperty("top", "0", "important");
    host.style.setProperty("left", "0", "important");
    host.style.setProperty("right", "0", "important");
    host.style.setProperty("z-index", "2147483645", "important");
    (document.body || document.documentElement).appendChild(host);
    const root = host.attachShadow({ mode: "open" });
    const top = (data.reasons || []).slice(0, 2).map((r) => r.label).join(" · ") || "결제 유인 문구";
    root.innerHTML = `
      <style>
      :host{all:initial}
      *{box-sizing:border-box;margin:0;font-family:-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Malgun Gothic",system-ui,sans-serif}
      .bar{display:flex;gap:10px;align-items:center;justify-content:center;flex-wrap:wrap;background:#3a2a0d;color:#ffe6b3;border-bottom:1px solid #ffc44d;padding:8px 14px;font-size:12.5px}
      .bar b{color:#fff}
      .bar button{font:inherit;font-size:11.5px;font-weight:800;background:transparent;color:#ffe6b3;border:1px solid rgba(255,196,77,.5);border-radius:8px;padding:3px 9px;cursor:pointer}
      </style>
      <div class="bar">⚠️ <b>결제·송금 사기 신호</b> — ${esc(top)} · 계좌 송금·상품권·코인 요구는 거절하세요.
        <button id="x">닫기</button></div>`;
    root.getElementById("x").addEventListener("click", removeBanner);
    bannerEl = host;
  }

  function removeBanner() {
    if (bannerEl) { bannerEl.remove(); bannerEl = null; }
  }

  const esc = (s) => String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");

  const locationhref = () => location.href;

  /* ── 서버 교차 확인 (URL 한 줄만 전송) ────────────────────────── */
  async function confirmWithServer(url, waitMs = 15000) {
    return new Promise((resolve) => {
      let done = false;
      const timer = setTimeout(() => { if (!done) { done = true; resolve(null); } }, waitMs);
      try {
        chrome.runtime.sendMessage({ type: "PREPAY_CHECK", url }, (res) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          resolve(res && !chrome.runtime.lastError ? res : null);
        });
      } catch (_) {
        done = true; clearTimeout(timer); resolve(null);
      }
    });
  }

  function serverLine(res) {
    if (!res) return "AI Gate 서버 확인은 응답이 없습니다. 브라우저 안 판정을 그대로 표시합니다.";
    if (res.ok === false) {
      if (res.error === "toll_required") return "서버 정밀 검사 무료 횟수를 모두 사용했습니다. 브라우저 안 판정을 그대로 표시합니다.";
      return `AI Gate 서버 확인 실패(${res.error || "오류"}). 브라우저 안 판정을 그대로 표시합니다.`;
    }
    const d = res.decision === "BLOCK" ? "차단" : res.decision === "WARN" ? "주의" : "통과";
    const n = (res.reasons || []).length;
    return `AI Gate 서버 정밀 검사: ${d} · 위험도 ${res.risk_score != null ? res.risk_score : "-"}/100 · 근거 ${n}건 (차단 판정은 무료로 확인됩니다)`;
  }

  /* ── 검사 실행 ─────────────────────────────────────────────────── */
  async function scan(opts = {}) {
    if (!settings.enabled) return { ok: true, disabled: true };
    const now = Date.now();
    const href = location.href;
    const host = location.hostname || "";
    const isGateTest = isOwnHost(host) && location.pathname.startsWith("/gate-test");
    const own = isOwnSite(host, location.pathname || "/");
    const trusted = isTrustedHost(host) || own;

    const text = pageText();
    if (!opts.force && last && href === evaluatedKey && Math.abs(text.length - lastLen) < 200) {
      return statusPayload();
    }
    lastLen = text.length;
    evaluatedKey = href;
    lastScanAt = now;

    let result;
    try { result = analyze(text, host, location.pathname || "/"); }
    catch (_) { return { ok: false, error: "analyze_failed" }; }

    last = {
      verdict: result.verdict, score: result.score, reasons: result.reasons,
      host, href, at: now, trusted: result.trusted, citeLike: result.citeLike,
      stats: result.stats, server: null
    };

    /* 신뢰 도메인은 자동 차단하지 않음 (다만 아주 강한 신호는 경고) */
    if (trusted && !isGateTest) {
      removeOverlay(); removeBanner();
      return statusPayload();
    }
    if (!settings.autoBlock) return statusPayload();

    let dismissed = false;
    try { dismissed = sessionStorage.getItem(DISMISS_KEY + host) === "1"; } catch (_) {}

    if (result.verdict === "BLOCK") {
      if (!dismissed) {
        serverNote = null;
        renderOverlay(last);
        bumpStats("block", host);
        /* 서버 교차 확인은 사용자 요청(BLOCK 확인) 시에만 · 결제 유발 없음 */
        confirmWithServer(href).then((res) => {
          last.server = res;
          if (!overlayEl) return;
          setServerNote(serverLine(res));
          if (res && res.ok !== false && res.decision && res.decision !== "BLOCK") {
            /* 로컬이 더 강하게 본 경우: 사유를 덧붙여 사용자 판단을 돕는다 */
            setServerNote(serverLine(res) + " — 브라우저 판정이 더 강합니다. 그래도 아래 문구를 직접 확인하세요.");
          }
          bumpServerDetail(res);
        });
      }
    } else if (result.verdict === "WARN") {
      removeOverlay();
      if (!dismissed) { renderBanner(last); bumpStats("warn", host); }
    } else {
      removeOverlay(); removeBanner();
    }
    return statusPayload();
  }

  function statusPayload() {
    return {
      ok: true, host: location.host, url: location.href,
      verdict: last ? last.verdict : "UNKNOWN",
      score: last ? last.score : null,
      reasons: last ? last.reasons : [],
      server: last ? last.server || null : null,
      enabled: settings.enabled && settings.autoBlock,
      trusted: last ? !!last.trusted : isTrustedHost(location.hostname)
    };
  }

  function bumpStats(verdict, host) {
    try { chrome.runtime.sendMessage({ type: "GUARD_EVENT", verdict, host }).catch(() => {}); } catch (_) {}
  }
  function bumpServerDetail(res) {
    try { chrome.runtime.sendMessage({ type: "GUARD_EVENT", verdict: "server_confirm", host: location.hostname, decision: res && res.decision }).catch(() => {}); } catch (_) {}
  }

  function scheduleScan(delay = 700) {
    if (scanTimer) return;
    scanTimer = setTimeout(() => { scanTimer = null; scan({}).catch(() => {}); }, delay);
  }

  /* ── 설정 ──────────────────────────────────────────────────────── */
  async function loadSettings() {
    try {
      const got = await chrome.storage.local.get(["guardEnabled", "guardAutoBlock"]);
      if (typeof got.guardEnabled === "boolean") settings.enabled = got.guardEnabled;
      if (typeof got.guardAutoBlock === "boolean") settings.autoBlock = got.guardAutoBlock;
    } catch (_) {}
  }

  function applySettings() {
    if (!settings.enabled) { removeOverlay(); removeBanner(); return; }
    if (!settings.autoBlock) { removeOverlay(); removeBanner(); return; }
    scan({ force: true }).catch(() => {});
  }

  /* ── 메시지 ────────────────────────────────────────────────────── */
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg !== "object") return;
    if (msg.type === "GUARD_STATUS") { sendResponse(statusPayload()); return false; }
    if (msg.type === "GUARD_RESCAN") {
      scan({ force: true })
        .then((r) => sendResponse({ ...statusPayload(), ...r }))
        .catch(() => sendResponse({ ok: false, error: "scan_failed" }));
      return true;
    }
    if (msg.type === "GUARD_SERVER_CHECK") {
      confirmWithServer(location.href).then((res) => {
        if (res && res.ok !== false && res.decision === "BLOCK" && settings.enabled && settings.autoBlock) {
          last = last || { verdict: "BLOCK", score: res.risk_score, reasons: (res.reasons || []).map((r) => ({ label: r.label, sample: "", weight: r.weight })), host: location.hostname, href: location.href, at: Date.now() };
          try { sessionStorage.removeItem(DISMISS_KEY + (location.hostname || "")); } catch (_) {}
          renderOverlay({ ...last, reasons: (res.reasons || []).map((r) => ({ label: r.label, sample: "", weight: r.weight })) });
          setServerNote(serverLine(res));
        }
        sendResponse({ ok: true, result: res });
      });
      return true;
    }
    if (msg.type === "GUARD_SHOW") {
      if (last) {
        try { sessionStorage.removeItem(DISMISS_KEY + (location.hostname || "")); } catch (_) {}
        renderOverlay(last, { force: true });
        sendResponse({ ok: true });
      } else sendResponse({ ok: false, error: "no_verdict" });
      return false;
    }
    return undefined;
  });

  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      if (changes.guardEnabled) settings.enabled = changes.guardEnabled.newValue !== false;
      if (changes.guardAutoBlock) settings.autoBlock = changes.guardAutoBlock.newValue !== false;
      if (changes.guardEnabled || changes.guardAutoBlock) applySettings();
    });
  } catch (_) {}

  /* ── 동적 페이지 감시 · SPA 주소 변경 ──────────────────────────── */
  const mo = new MutationObserver(() => {
    if (Date.now() - lastScanAt < 2500) return;
    scheduleScan(1500);
  });

  function watch() {
    try { mo.observe(document.documentElement, { childList: true, subtree: true, characterData: false }); } catch (_) {}
    setInterval(() => {
      if (location.href !== navigatedHref) {
        navigatedHref = location.href;
        evaluatedKey = null; lastLen = -1;
        removeOverlay(); removeBanner();
        scheduleScan(500);
      }
    }, 1500);
  }

  (async () => {
    await loadSettings();
    if (!settings.enabled) return;
    scheduleScan(500);
    setTimeout(() => scheduleScan(300), 1600);
    setTimeout(() => scheduleScan(300), 4000);
    watch();
  })();
})();
