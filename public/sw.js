/* YouTube AI Gate — 최소 Service Worker
   · 설치 가능(PWA) 조건 충족 + 홈 화면 아이콘
   · 안드로이드 공유 시트(share_target)로 /?text=…&url=… 이 열릴 때 그대로 네트워크로 보낸다
   · 껍데기(HTML/CSS/JS)만 캐시 → 오프라인에서도 화면은 뜨고, API는 항상 실시간 */

const CACHE = "yt-gate-v3-2026-12-08";
const SHELL = [
  "/",
  "/index.html",
  "/assets/style.css?v=6",
  "/assets/app.js?v=23",
  "/favicon.svg",
  "/manifest.webmanifest",
  "/icons/icon-192.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((c) => Promise.all(SHELL.map((u) => c.add(new Request(u, { cache: "reload" })).catch(() => {}))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return; // API는 항상 실시간

  /* 화면 이동(내비게이션)은 네트워크 우선 — 공유로 들어온 쿼리도 그대로 전달된다 */
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put("/index.html", copy)).catch(() => {});
          return res;
        })
        .catch(() => caches.match("/index.html").then((r) => r || caches.match("/")))
    );
    return;
  }

  /* 정적 자원은 캐시 우선 + 뒤에서 갱신 */
  event.respondWith(
    caches.match(req).then((hit) => {
      const net = fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => hit);
      return hit || net;
    })
  );
});
