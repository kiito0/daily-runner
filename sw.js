/* アプリのファイルを端末に保存し、通信がなくても起動できるようにする（共通仕様 F-25） */
// 版数は「dr-v1-〈仕様書の版〉.〈その版での連番〉」。画面やファイルを変えたら必ず上げる
const VERSION = "dr-v1-2.5.1";
const SHELL = ["./", "index.html", "app.js", "core.js", "config.js", "demo-data.js", "manifest.json", "icons/favicon.ico", "icons/favicon-32.png", "icons/apple-touch-icon.png", "icons/icon-192.png", "icons/icon-512.png", "icons/icon-maskable-512.png"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET") return;
  // データ（Sheets API）と Google のログインは保存しない（データは IndexedDB に保存する）
  if (u.hostname.endsWith("googleapis.com") && !u.hostname.startsWith("fonts.")) return;
  if (u.hostname === "accounts.google.com" || u.hostname === "apis.google.com" || u.hostname === "docs.google.com") return;
  if (u.origin === location.origin) {
    // アプリのファイル：保存した内容を先に返し、裏で更新する
    e.respondWith(caches.open(VERSION).then(async (c) => {
      const hit = await c.match(e.request, { ignoreSearch: true });
      const net = fetch(e.request).then((r) => { if (r.ok) c.put(e.request, r.clone()); return r; }).catch(() => hit);
      return hit || net;
    }));
  } else if (u.hostname === "fonts.googleapis.com" || u.hostname === "fonts.gstatic.com") {
    e.respondWith(caches.open(VERSION + "-font").then(async (c) => (await c.match(e.request)) || fetch(e.request).then((r) => { c.put(e.request, r.clone()); return r; })));
  }
});
