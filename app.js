/* Daily Runner Ver1 振り返り：画面・読み込み・Google 接続（DR-SPEC-002 2.0 の第2章・5章） */
(function () {
  "use strict";
  const C = window.DRCore;
  const CFG = window.DR_CONFIG || {};
  const $app = document.getElementById("app");
  const qs = new URLSearchParams(location.search);
  const DEMO = qs.has("demo") || !CFG.CLIENT_ID;
  const RANGES = ["'毎日の記録'!A1:ZZ", "'タスク'!A1:F", "'目標'!A1:G"];
  const SCOPE = "https://www.googleapis.com/auth/drive.file";

  const state = { raw: null, model: null, loadedAt: null, ws: null, error: null, needReconnect: false, loading: false };

  // ---------- 今日（テスト用に ?today=2026-11-15 で固定できる） ----------
  function today() {
    const t = qs.get("today");
    if (t) { const s = C.parseDate(t); if (s !== null) return s; }
    return C.recordDay(new Date());
  }

  // ---------- 端末内の保存（IndexedDB） ----------
  const idb = {
    db: null,
    open() { return this.db || (this.db = new Promise((res, rej) => { const r = indexedDB.open("daily-runner", 1); r.onupgradeneeded = () => r.result.createObjectStore("kv"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); })); },
    async get(k) { try { const db = await this.open(); return await new Promise((res) => { const q = db.transaction("kv").objectStore("kv").get(k); q.onsuccess = () => res(q.result); q.onerror = () => res(undefined); }); } catch { return undefined; } },
    async set(k, v) { try { const db = await this.open(); await new Promise((res) => { const tx = db.transaction("kv", "readwrite"); tx.objectStore("kv").put(v, k); tx.oncomplete = res; tx.onerror = res; }); } catch { /* 保存できなくても表示は続ける */ } },
  };
  const ls = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };

  // ---------- Google 接続（Google Identity Services と Picker） ----------
  const g = {
    token: null, exp: 0, client: null, scriptsReady: null,
    loadScripts() {
      if (this.scriptsReady) return this.scriptsReady;
      const add = (src) => new Promise((res, rej) => { const s = document.createElement("script"); s.src = src; s.async = true; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
      return (this.scriptsReady = Promise.all([add("https://accounts.google.com/gsi/client"), add("https://apis.google.com/js/api.js")]));
    },
    valid() { return this.token && Date.now() < this.exp - 60000; },
    restore() { const t = sessionStorage.getItem("dr_token"), e = +sessionStorage.getItem("dr_exp"); if (t && Date.now() < e) { this.token = t; this.exp = e; } },
    /** ボタンを押したときに呼ぶ（ポップアップには利用者の操作が要る） */
    async connect(consent) {
      await this.loadScripts();
      return new Promise((res, rej) => {
        this.client = google.accounts.oauth2.initTokenClient({ client_id: CFG.CLIENT_ID, scope: SCOPE, callback: (r) => {
          if (r.error) return rej(new Error(r.error));
          this.token = r.access_token; this.exp = Date.now() + r.expires_in * 1000;
          sessionStorage.setItem("dr_token", this.token); sessionStorage.setItem("dr_exp", String(this.exp)); res();
        } });
        this.client.requestAccessToken({ prompt: consent ? "consent" : "" });
      });
    },
    async pick() {
      await this.loadScripts();
      await new Promise((res) => gapi.load("picker", res));
      return new Promise((res) => {
        const view = new google.picker.DocsView(google.picker.ViewId.SPREADSHEETS).setMode(google.picker.DocsViewMode.LIST);
        new google.picker.PickerBuilder().addView(view).setOAuthToken(this.token).setDeveloperKey(CFG.API_KEY).setAppId(CFG.APP_ID)
          .setTitle("「Daily Runner データ」を選んでください")
          .setCallback((d) => { if (d.action === google.picker.Action.PICKED) res(d.docs[0].id); if (d.action === google.picker.Action.CANCEL) res(null); })
          .build().setVisible(true);
      });
    },
    async api(path) {
      const r = await fetch("https://sheets.googleapis.com/v4/spreadsheets/" + path, { headers: { Authorization: "Bearer " + this.token } });
      if (r.status === 401) { this.token = null; sessionStorage.removeItem("dr_token"); const e = new Error("auth"); e.auth = true; throw e; }
      if (!r.ok) { const e = new Error("http " + r.status); e.status = r.status; throw e; }
      return r.json();
    },
  };

  /** 3つのシートを1回で読む（2.1）。シートがないときは MD-07 用に名前を返す */
  async function fetchRaw() {
    if (DEMO) return JSON.parse(JSON.stringify(window.DR_DEMO));
    const id = ls.get("dr_sheet");
    const q = RANGES.map((r) => "ranges=" + encodeURIComponent(r)).join("&");
    try {
      const j = await g.api(`${id}/values:batchGet?${q}&valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER`);
      const v = j.valueRanges.map((x) => x.values || []);
      return { daily: v[0], tasks: v[1], goals: v[2] };
    } catch (e) {
      if (e.status === 400) { // 範囲を読めない＝シートがない。どれがないかを調べる
        const meta = await g.api(`${id}?fields=sheets.properties.title`);
        const titles = meta.sheets.map((s) => s.properties.title);
        const raw = {};
        if (titles.includes("毎日の記録")) raw.daily = [[]]; if (titles.includes("タスク")) raw.tasks = [[]]; if (titles.includes("目標")) raw.goals = [[]];
        return raw;
      }
      throw e;
    }
  }

  async function load() {
    if (state.loading) return;
    if (!DEMO && !g.valid()) { state.needReconnect = !!state.raw || !!ls.get("dr_sheet"); render(); return; }
    state.loading = true; render();
    try {
      const raw = await fetchRaw();
      state.raw = raw; state.loadedAt = Date.now(); state.error = null; state.needReconnect = false;
      if (!DEMO) await idb.set("cache", { raw, loadedAt: state.loadedAt, sheet: ls.get("dr_sheet") });
    } catch (e) {
      if (e.auth) state.needReconnect = true; else state.error = "load";
    } finally { state.loading = false; refreshModel(); render(); }
  }
  function refreshModel() {
    state.model = state.raw ? C.buildModel(state.raw) : null;
    if (state.ws === null) state.ws = C.weekStart(today());
  }

  // ---------- 表示 ----------
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  // アイコン：Material Symbols の形を SVG で内蔵する（通信がなくても崩れないように）
  const ICONS = {
    refresh: "M17.65 6.35A7.958 7.958 0 0 0 12 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08A5.99 5.99 0 0 1 12 18c-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z",
    chevron_left: "M15.41 7.41 14 6l-6 6 6 6 1.41-1.41L10.83 12z",
    chevron_right: "M10 6 8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z",
    login: "M11 7 9.6 8.4l2.6 2.6H2v2h10.2l-2.6 2.6L11 17l5-5-5-5zm9 12h-8v2h8c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2h-8v2h8v14z",
  };
  const icon = (n) => `<svg class="ms" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[n]}"/></svg>`;
  function fmtLoaded(t) { const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()}（${"日月火水木金土"[d.getDay()]}）${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`; }

  function render() {
    if (!DEMO && !ls.get("dr_sheet")) return renderSetup();
    const m = state.model;
    const top = `<div class="top"><h1>振り返り</h1><button class="ib" id="bRefresh" ${state.loading ? "disabled" : ""}>${icon("refresh")}${state.loading ? "読み込み中" : "最新にする"}</button></div>`;
    if (!m) { // まだ一度も読み込めていない：カードの枠だけを出す
      const msg = state.needReconnect ? reconnectBanner() : state.error ? `<div class="banner">スプレッドシートを読み込めませんでした。通信を確かめて「最新にする」を押してください</div>` : "";
      $app.innerHTML = top + msg + `<div class="card skel"></div><div class="card skel"></div><div class="card skel"></div>`;
      return bind();
    }
    if (m.missing) {
      $app.innerHTML = top + `<div class="center">「${esc(m.missing[0])}」シートが見つかりません。スプレッドシート「Daily Runner データ」を確かめてください<br><button class="btn sec" id="bOpen">スプレッドシートを開く</button></div>`;
      return bind();
    }
    const v = C.weekView(m, state.ws, today());
    let h = top;
    h += `<div class="nav"><button id="bPrev" ${v.canPrev ? "" : "disabled"}>${icon("chevron_left")}前の週</button><div class="wk">${v.header}${v.sub ? `<small>${v.sub}</small>` : ""}</div><button id="bNext" ${v.canNext ? "" : "disabled"}>次の週${icon("chevron_right")}</button></div>`;
    if (state.needReconnect) h += reconnectBanner();
    if (state.error) h += `<div class="banner">スプレッドシートを読み込めませんでした。${fmtLoaded(state.loadedAt)}に読み込んだ内容を表示しています</div>`;
    if (v.unreadable) { const f = v.unreadable.first; h += `<div class="banner">読めない値が ${v.unreadable.count}件 あります。スプレッドシートで確かめてください（${esc(f.sheet)} ${f.row}行目 ${esc(f.header)}${v.unreadable.count > 1 ? " ほか" : ""}）</div>`; }
    h += taskCard(v.task) + habitCard(v.habit) + v.goals.map(goalCard).join("") + (v.plan ? planCard(v.plan) : "");
    h += `<div class="foot">${state.loadedAt ? fmtLoaded(state.loadedAt) + " に読み込み" : ""}${DEMO ? "（入力例）" : ""}</div>`;
    h += `<button class="open" id="bOpen">スプレッドシートを開く</button>`;
    $app.innerHTML = h;
    bind();
  }
  function reconnectBanner() { return `<div class="banner">Google への接続が切れました。<button id="bReconnect">接続する</button></div>`; }

  function taskCard(t) {
    const max = Math.max(1, ...t.perDay.map((x) => x || 0));
    const bars = t.perDay.map((x, i) => `<div><i class="${x === null ? "f" : ""}" style="height:${x === null ? 0 : Math.max(2, Math.round((x / max) * 100))}%"></i>${C.DOW[i]}${x === null ? "" : " " + x}</div>`).join("");
    return `<section class="card"><div class="q"><span>タスク</span></div><div class="a">${t.total}<small> 件 完了（${t.cmp}）</small></div><div class="bars">${bars}</div>${t.remaining ? `<div class="sub">いま残っているタスク ${t.remaining.n}件（うち今日やる ${t.remaining.today}件）</div>` : ""}</section>`;
  }
  function habitCard(hb) {
    if (hb.empty) return `<section class="card"><div class="q"><span>習慣</span></div><div class="empty">この週の記録はありません</div></section>`;
    const grid = `<div class="grid"><span></span>${C.DOW.map((d) => `<span class="h">${d}</span>`).join("")}${hb.rows.map((r) => `<span>${esc(r.name)}</span>${r.cells.map((c) => `<i class="${c === "o" ? "o" : c === "x" ? "x" : c === "f" ? "f" : ""}" aria-label="${{ o: "できた", x: "できなかった", "-": "未記録", f: "" }[c]}"></i>`).join("")}`).join("")}</div>`;
    return `<section class="card"><div class="q"><span>習慣</span></div><div style="margin:2px 0">${hb.days}日 記録、達成率 <b>${hb.rate}%</b> <span class="sub">${hb.cmp ? `（${hb.cmp}）` : ""}</span></div>${grid}<div class="leg"><span><b style="background:var(--ok)"></b>できた</span><span><b style="background:var(--ng)"></b>できなかった</span><span><b style="background:var(--none)"></b>未記録</span></div></section>`;
  }
  function spark(points, target) {
    if (!points || !points.length) return "";
    const vals = points.map((p) => p.v).concat([target]);
    const lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1;
    const y = (x) => 6 + (1 - (x - lo) / span) * 44, xx = (i) => 6 + i * (318 / 6);
    return `<svg width="100%" height="56" viewBox="0 0 330 56" role="img" aria-label="その週の推移"><line x1="0" y1="${y(target)}" x2="330" y2="${y(target)}" stroke="#f2b84b" stroke-dasharray="4 4"/><polyline fill="none" stroke="#6ea8fe" stroke-width="2.5" points="${points.map((p) => `${xx(p.i)},${y(p.v)}`).join(" ")}"/>${points.map((p) => `<circle cx="${xx(p.i)}" cy="${y(p.v)}" r="3" fill="#6ea8fe"/>`).join("")}</svg>`;
  }
  function goalCard(c) {
    const head = `<div class="q"><span>${esc(c.name)}</span>${c.deadlineLabel ? `<span>${esc(c.deadlineLabel)}</span>` : ""}</div>`;
    if (c.error) return `<section class="card">${head}<div class="err">目標の行に誤りがあります：${esc(c.error)}</div></section>`;
    if (c.empty && !c.lastRecord) return `<section class="card">${head}<div class="empty">この週の記録はありません</div></section>`;
    let h = head;
    if (c.empty) h += `<div class="empty">この週の記録はありません<br>${esc(c.lastRecord)}</div>`;
    h += `<div class="big"><b>${esc(c.valueText)}</b>${esc(c.main)}</div>`;
    if (c.points) h += spark(c.points, c.target);
    if (c.progress !== undefined) h += `<div class="pb"><i style="width:${Math.round(c.progress * 100)}%"></i></div>`;
    const sub = [c.diff, c.pace].filter(Boolean).map(esc).join("<br>");
    if (sub) h += `<div class="sub">${sub}</div>`;
    if (c.done) h += `<div class="done">${esc(c.done)}</div>`;
    return `<section class="card">${h}</section>`;
  }
  function planCard(p) { return `<section class="card plan"><div class="q"><span>予定</span></div>${p.map((x) => `<div class="it"><b>${esc(x.date)}</b>${esc(x.name)}</div>`).join("")}</section>`; }

  function renderSetup() {
    $app.innerHTML = `<div class="center"><h1 style="font-size:20px;margin-bottom:12px">Daily Runner 振り返り</h1>Google にログインし、スプレッドシート「Daily Runner データ」を選んでください。<br><button class="btn" id="bSetup">${icon("login")}ログインして選ぶ</button><br><button class="btn sec" id="bDemo">入力例で試す</button></div>`;
    document.getElementById("bSetup").onclick = async () => {
      try {
        await g.connect(true);
        const id = await g.pick(); if (!id) return;
        ls.set("dr_sheet", id);
        const meta = await g.api(`${id}?fields=sheets.properties(sheetId,title)`);
        const s = meta.sheets.find((x) => x.properties.title === "毎日の記録");
        if (s) ls.set("dr_gid", String(s.properties.sheetId));
        render(); load();
      } catch (e) { alertBanner("ログインまたはファイルの選択ができませんでした。もう一度お試しください"); }
    };
    document.getElementById("bDemo").onclick = () => { location.search = "?demo=1"; };
  }
  function alertBanner(t) { $app.insertAdjacentHTML("afterbegin", `<div class="banner" style="margin-top:12px">${esc(t)}</div>`); }

  function bind() {
    const on = (id, fn) => { const e = document.getElementById(id); if (e) e.onclick = fn; };
    on("bRefresh", () => load());
    on("bPrev", () => { state.ws -= 7; render(); });
    on("bNext", () => { state.ws += 7; render(); });
    on("bReconnect", async () => { try { await g.connect(false); state.needReconnect = false; load(); } catch { /* 閉じられた */ } });
    on("bOpen", () => openSheet());
  }
  function openSheet() {
    if (DEMO) { alertBanner("入力例ではスプレッドシートを開けません"); return; }
    const id = ls.get("dr_sheet"), gid = ls.get("dr_gid");
    let url = `https://docs.google.com/spreadsheets/d/${id}/edit`;
    if (gid !== null && state.model && state.model.firstDate !== null) url += `#gid=${gid}&range=A${today() - state.model.firstDate + 2}`;
    state.openedSheet = true;
    window.open(url, "_blank", "noopener");
  }

  // 前面に戻ったら読み込み直す（2.1）
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && (DEMO || ls.get("dr_sheet"))) load(); });

  // ---------- 起動 ----------
  (async function start() {
    if ("serviceWorker" in navigator && !qs.has("nosw")) navigator.serviceWorker.register("sw.js").catch(() => {});
    if (!DEMO) {
      g.restore();
      const cache = await idb.get("cache");
      if (cache && cache.sheet === ls.get("dr_sheet")) { state.raw = cache.raw; state.loadedAt = cache.loadedAt; } // 前回の内容を先に出す
    }
    refreshModel(); render();
    if (DEMO || ls.get("dr_sheet")) load();
  })();
})();
