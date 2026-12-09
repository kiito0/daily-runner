/* DailyRunner Ver1 振り返り・タスク・習慣：画面・読み込み・Google 接続（DR-SPEC-002 の第2章・5章） */
(function () {
  "use strict";
  const C = window.DRCore;
  const CFG = window.DR_CONFIG || {};
  const $app = document.getElementById("app");
  const qs = new URLSearchParams(location.search);
  const DEMO = qs.has("demo") || !CFG.CLIENT_ID;
  const RANGES = ["'毎日の記録'!A1:ZZ", "'タスク'!A1:F", "'目標'!A1:G"];
  const SCOPE = "https://www.googleapis.com/auth/drive.file";

  const state = { raw: null, model: null, loadedAt: null, ws: null, error: null, needReconnect: false, loading: false, page: pageFromHash(), filter: "today", sel: null, busy: false, adding: false,
    hDay: null, hYM: null, hChip: "all", hOff: readOff(), choosing: false, hq: [], hRunning: false };
  /** 表示するページ：#review（振り返り S-D01）、#tasks（タスク S-D02）、#habits（習慣 S-D03） */
  function pageFromHash() { return location.hash === "#tasks" ? "tasks" : location.hash === "#habits" ? "habits" : "review"; }
  const PAGES = ["tasks", "habits", "review"]; // 左から（ナビ・スワイプ・点の順）
  /** 続けない習慣の名前（端末に保存。1.5 の9）。続ける方ではなく続けない方を持つので、新しく足した列は「続ける」になる */
  function readOff() { try { return JSON.parse(localStorage.getItem("dr_habit_off") || "[]"); } catch { return []; } }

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
    async api(path, method, body) {
      const opt = { method: method || "GET", headers: { Authorization: "Bearer " + this.token } };
      if (body) { opt.headers["Content-Type"] = "application/json"; opt.body = JSON.stringify(body); }
      const r = await fetch("https://sheets.googleapis.com/v4/spreadsheets/" + path, opt);
      if (r.status === 401) { this.token = null; sessionStorage.removeItem("dr_token"); const e = new Error("auth"); e.auth = true; throw e; }
      if (!r.ok) { const e = new Error("http " + r.status); e.status = r.status; throw e; }
      return r.json();
    },
  };

  /** 「スプレッドシートを開く」で使うシートの ID（gid）を保存する（毎日の記録・タスク） */
  async function saveGids(id) {
    const meta = await g.api(`${id}?fields=sheets.properties(sheetId,title)`);
    const gidOf = (t) => { const s = meta.sheets.find((x) => x.properties.title === t); return s ? String(s.properties.sheetId) : null; };
    if (gidOf("毎日の記録") !== null) ls.set("dr_gid", gidOf("毎日の記録"));
    if (gidOf("タスク") !== null) ls.set("dr_gid_tasks", gidOf("タスク"));
  }

  /** 3つのシートを1回で読む（2.1）。シートがないときは MD-07 用に名前を返す */
  async function fetchRaw() {
    if (DEMO) return JSON.parse(JSON.stringify(window.DR_DEMO));
    const id = ls.get("dr_sheet");
    const q = RANGES.map((r) => "ranges=" + encodeURIComponent(r)).join("&");
    if (ls.get("dr_gid_tasks") === null) await saveGids(id).catch(() => {}); // 2.3 版より前に設定した端末だけ、1回だけ取る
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
    // 今週を見ていたなら、開いたまま週をまたいでも（月曜4時）今週に合わせる。過去の週を見ていたらそのまま
    const t = today();
    if (state.ws === null || (state.lastToday !== undefined && state.ws === C.weekStart(state.lastToday))) state.ws = C.weekStart(t);
    state.lastToday = t;
  }

  // ---------- 表示 ----------
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  // アイコン：Material Symbols の形を SVG で内蔵する（通信がなくても崩れないように）
  const ICONS = {
    refresh: "M17.65 6.35A7.958 7.958 0 0 0 12 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08A5.99 5.99 0 0 1 12 18c-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z",
    chevron_left: "M15.41 7.41 14 6l-6 6 6 6 1.41-1.41L10.83 12z",
    chevron_right: "M10 6 8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z",
    paw: "M4.5 9.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4zm4.5-4a2 2 0 1 0 0-4 2 2 0 0 0 0 4zm6 0a2 2 0 1 0 0-4 2 2 0 0 0 0 4zm4.5 4a2 2 0 1 0 0-4 2 2 0 0 0 0 4zm-2.66 4.36c-.87-1.02-1.6-1.89-2.48-2.91-.46-.54-1.05-1.08-1.75-1.32-.11-.04-.22-.07-.33-.09-.25-.04-.52-.04-.78-.04s-.53 0-.79.05c-.11.02-.22.05-.33.09-.7.24-1.28.78-1.75 1.32-.87 1.02-1.6 1.89-2.48 2.91-1.31 1.31-2.92 2.76-2.62 4.79.29 1.02 1.02 2.03 2.33 2.32.73.15 3.06-.44 5.54-.44h.18c2.48 0 4.81.58 5.54.44 1.31-.29 2.04-1.31 2.33-2.32.31-2.04-1.3-3.49-2.61-4.8z",
    bar_chart: "M5 9.2h3V19H5zM10.6 5h2.8v14h-2.8zm5.6 8H19v6h-2.8z",
    checklist: "M22 7h-9v2h9V7zm0 8h-9v2h9v-2zM5.54 11 2 7.46l1.41-1.41 2.12 2.12 4.24-4.24 1.41 1.41L5.54 11zm0 8L2 15.46l1.41-1.41 2.12 2.12 4.24-4.24 1.41 1.41L5.54 19z",
    event_available: "M16.53 11.06 15.47 10l-4.88 4.88-2.12-2.12-1.06 1.06L10.59 17l5.94-5.94zM19 3h-1V1h-2v2H8V1H6v2H5c-1.11 0-1.99.9-1.99 2L3 19a2 2 0 0 0 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm0 16H5V8h14v11z",
    star: "M12 17.27 18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z",
    star_border: "m22 9.24-7.19-.62L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21 12 17.27 18.18 21l-1.63-7.03L22 9.24zM12 15.4l-3.76 2.27 1-4.28-3.32-2.88 4.38-.38L12 6.1l1.71 4.04 4.38.38-3.32 2.88 1 4.28L12 15.4z",
    close: "M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z",
    check: "M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z",
    add: "M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z",
    table: "M3 3v18h18V3H3zm8 16H5v-6h6v6zm0-8H5V5h6v6zm8 8h-6v-6h6v6zm0-8h-6V5h6v6z",
    sparkle: "M19 9l1.25-2.75L23 5l-2.75-1.25L19 1l-1.25 2.75L15 5l2.75 1.25L19 9zm-7.5.5L9 4 6.5 9.5 1 12l5.5 2.5L9 20l2.5-5.5L17 12l-5.5-2.5zM19 15l-1.25 2.75L15 19l2.75 1.25L19 23l1.25-2.75L23 19l-2.75-1.25L19 15z",
    open_in_new: "M19 19H5V5h7V3H5c-1.11 0-2 .9-2 2v14c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2v-7h-2v7zM14 3v2h3.59l-9.83 9.83 1.41 1.41L19 6.41V10h2V3h-7z",
    forum: "M21 6h-2v9H6v2c0 .55.45 1 1 1h11l4 4V7c0-.55-.45-1-1-1zm-4 6V3c0-.55-.45-1-1-1H3c-.55 0-1 .45-1 1v14l4-4h10c.55 0 1-.45 1-1z",
    login: "M11 7 9.6 8.4l2.6 2.6H2v2h10.2l-2.6 2.6L11 17l5-5-5-5zm9 12h-8v2h8c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2h-8v2h8v14z",
  };
  const icon = (n) => `<svg class="ms" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[n]}"/></svg>`;
  /** スプレッドシートへのリンク（全ページ共通の形） */
  const sheetLink = (id) => `<button class="sheet-link" id="${id}">${icon("table")}スプレッドシートで開く${icon("open_in_new")}</button>`;
  function fmtLoaded(t) { const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()}（${"日月火水木金土"[d.getDay()]}）${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`; }

  function render() {
    if (!DEMO && !ls.get("dr_sheet")) return renderSetup();
    const m = state.model, pi = PAGES.indexOf(state.page);
    // 共通の上部（🐾 DailyRunner、ページの位置）と下部のナビ
    const head = `<header class="hd"><h1>${icon("paw")}DailyRunner</h1><button class="ib" id="bRefresh" ${state.loading ? "disabled" : ""}>${icon("refresh")}${state.loading ? "読み込み中" : "最新にする"}</button></header>`
      + `<div class="dots" aria-hidden="true">${PAGES.map((_, i) => `<span class="${i === pi ? "on" : ""}"></span>`).join("")}</div>`;
    const nav = `<nav class="bnav">${[["tasks", "タスク", "checklist"], ["habits", "習慣", "event_available"], ["review", "振り返り", "bar_chart"]].map(([p, t, ic]) => `<button data-page="${p}" class="${state.page === p ? "on" : ""}" aria-current="${state.page === p ? "page" : "false"}">${icon(ic)}${t}</button>`).join("")}</nav>`;
    if (!m) { // まだ一度も読み込めていない：カードの枠だけを出す
      const msg = state.needReconnect ? reconnectBanner() : state.error ? `<div class="banner">スプレッドシートを読み込めませんでした。通信を確かめて「最新にする」を押してください</div>` : "";
      $app.innerHTML = head + msg + `<div class="card skel"></div><div class="card skel"></div><div class="card skel"></div>` + nav;
      return bind();
    }
    if (m.missing) {
      $app.innerHTML = head + `<div class="center">「${esc(m.missing[0])}」シートが見つかりません。スプレッドシート「Daily Runner データ」を確かめてください</div>` + sheetLink("bOpen") + nav;
      return bind();
    }
    let banners = "";
    if (state.needReconnect) banners += reconnectBanner();
    if (state.error) banners += `<div class="banner">スプレッドシートを読み込めませんでした。${fmtLoaded(state.loadedAt)}に読み込んだ内容を表示しています</div>`;
    if (state.writeError) banners += `<div class="banner">${esc(state.writeError)}</div>`;
    if (state.notice) { banners += `<div class="banner">${esc(state.notice)}</div>`; state.notice = null; } // 1回だけ出す
    if (m.unreadable.length) { const f = m.unreadable[0], n = m.unreadable.length; banners += `<div class="banner">読めない値が ${n}件 あります。スプレッドシートで確かめてください（${esc(f.sheet)} ${f.row}行目 ${esc(f.header)}${n > 1 ? " ほか" : ""}）</div>`; }
    const foot = `<div class="foot">${state.loadedAt ? fmtLoaded(state.loadedAt) + " に読み込み" : ""}${DEMO ? "（入力例）" : ""}</div>`;
    let h = head;
    if (state.page === "tasks") {
      h += banners + taskPage() + sheetLink("bOpenTasks") + foot;
    } else if (state.page === "habits") {
      h += habitPage(banners) + foot;
    } else {
      const v = C.weekView(m, state.ws, today());
      h += `<div class="nav"><button id="bPrev" ${v.canPrev ? "" : "disabled"}>${icon("chevron_left")}前の週</button><div class="wk">${v.header}${v.sub ? `<small>${v.sub}</small>` : ""}</div><button id="bNext" ${v.canNext ? "" : "disabled"}>次の週${icon("chevron_right")}</button></div>`;
      h += banners;
      h += taskCard(v.task) + habitCard(v.habit) + v.goals.map(goalCard).join("") + (v.plan ? planCard(v.plan) : "");
      h += sheetLink("bOpen") + foot;
    }
    h += nav;
    // 数値を入れている途中に書き込みや読み込みで描き直しても、入れかけの値とカーソルを残す
    const a = document.activeElement, typing = a && a.dataset && a.dataset.num !== undefined ? { idx: a.dataset.num, v: a.value } : null;
    $app.innerHTML = h;
    if (typing) { const i = $app.querySelector(`[data-num="${typing.idx}"]`); if (i && !i.disabled) { i.value = typing.v; i.focus(); } }
    bind();
  }

  // ---------- タスクのページ（S-D02。2026/12/01 の画面イメージ） ----------
  const linkify = (s) => esc(s).replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${u}" target="_blank" rel="noopener">${u.replace(/^https?:\/\/(www\.)?/, "").slice(0, 40)}${u.length > 48 ? "…" : ""}</a>`);
  function currentList() { return C.taskList(state.model, today(), state.filter); }
  function taskPage() {
    const L = currentList();
    if (state.filter.startsWith("cat:") && !L.cats.includes(state.filter.slice(4))) { state.filter = "all"; return taskPage(); }
    const chips = [["today", "★ 今日やる"], ["all", "すべて"]].concat(L.cats.map((c) => ["cat:" + c, c]));
    let h = `<div class="chips" role="tablist">${chips.map(([f, t]) => `<button class="chip ${state.filter === f ? "on" : ""}" data-filter="${esc(f)}" aria-pressed="${state.filter === f}">${esc(t)}</button>`).join("")}</div>`;
    const openItems = L.items.filter((x) => !x.done);
    if (state.sel === null || !openItems.some((x) => x.row === state.sel)) state.sel = openItems.length ? openItems[0].row : null;
    if (L.items.length) h += L.items.map(taskRow).join("");
    else h += `<div class="empty tk-empty">${state.filter === "today" ? "★をつけたタスクがここに出ます。「すべて」から★を押して、今日やるタスクを選んでください" : "タスクはありません"}</div>`;
    h += aiPanel(openItems.find((x) => x.row === state.sel));
    h += `<button class="fab" id="bAdd" aria-label="タスク追加">${icon("add")}</button>`;
    if (state.adding) h += addSheet();
    return h;
  }
  function taskRow(x) {
    const sel = !x.done && x.row === state.sel;
    return `<article class="tk ${x.done ? "done" : ""} ${sel ? "sel" : ""}" data-sel="${x.done ? "" : x.row}">`
      + `<button class="chk ${x.done ? "on" : ""}" data-done="${x.row}" aria-label="${x.done ? "完了を取り消す" : "完了にする"}" ${state.busy ? "disabled" : ""}>${x.done ? icon("check") : ""}</button>`
      + `<div class="tk-c"><p class="tk-n">${linkify(x.name)}</p><p class="tk-m ${x.overdue ? "od" : ""}">${esc(x.meta)}</p></div>`
      + (x.done ? `<span class="star-sp"></span>` : `<button class="star ${x.star ? "on" : ""}" data-star="${x.row}" aria-label="${x.star ? "今日やるを外す" : "今日やるにする"}" aria-pressed="${x.star}" ${state.busy ? "disabled" : ""}>${icon(x.star ? "star" : "star_border")}</button>`)
      + `</article>`;
  }
  function aiPanel(x) {
    const body = x
      ? `<div class="ai-sug"><div class="label">相談するタスク（カードを押して選ぶ）</div>「${esc(x.name)}」${x.memo ? `<div class="ai-memo">${esc(x.memo.length > 80 ? x.memo.slice(0, 80) + "…" : x.memo)}</div>` : ""}</div>`
        + `<div class="ai-acts"><button class="ai-btn pri" data-ai="advice">アドバイスをもらう ↗</button><button class="ai-btn" data-ai="split">タスクを分解する ↗</button></div>`
      : `<div class="ai-sug">相談できるタスクがありません</div>`;
    return `<section class="ai"><div class="ai-h"><div class="ai-i">${icon("sparkle")}</div><div><p class="ai-t">タスク消化フォローアップ</p><p class="ai-s">AIがタスクの進め方をサポート</p></div></div>${body}</section>`;
  }
  function addSheet() {
    const cat = state.filter.startsWith("cat:") ? state.filter.slice(4) : "";
    return `<div class="sheet-bg" id="bAddClose"></div><form class="sheet" id="fAdd"><h2>タスクを追加</h2>`
      + `<input id="iName" type="text" placeholder="タスク名" autocomplete="off" required>`
      + `<input id="iCat" type="text" placeholder="分類（なくてよい）" value="${esc(cat)}" autocomplete="off">`
      + `<label class="ck"><input id="iStar" type="checkbox" ${state.filter === "today" ? "checked" : ""}>★ 今日やる</label>`
      + `<div class="sheet-b"><button type="button" class="btn sec" id="bAddCancel">やめる</button><button type="submit" class="btn" ${state.busy ? "disabled" : ""}>追加</button></div></form>`;
  }
  function askAI(kind) {
    const x = currentList().items.find((t) => t.row === state.sel && !t.done);
    if (x) window.open("https://claude.ai/new?q=" + encodeURIComponent(C.aiPrompt(x, kind)), "_blank", "noopener");
  }

  // ---------- タスクの書き込み（完了日・状態・追加） ----------
  /** 端末の内容を先に変えて表示し、スプレッドシートに書く。書く前に、その行のタスク名が変わっていないか確かめる */
  async function writeTask(row, colKey, value, expectName) {
    const m = state.model, col = m.taskCols[colKey];
    if (col < 0) { state.writeError = `タスクシートに「${{ done: "完了日", state: "状態" }[colKey]}」の列がありません`; return render(); }
    const r = state.raw.tasks[row - 1] || (state.raw.tasks[row - 1] = []);
    while (r.length <= col) r.push("");
    const before = r[col];
    r[col] = colKey === "done" && value ? today() : value; // 端末の内容は通し番号で持つ
    state.writeError = null; refreshModel(); render();
    if (DEMO) return;
    if (!g.valid()) { r[col] = before; refreshModel(); state.needReconnect = true; state.writeError = "Google への接続が切れたため、スプレッドシートに書き込めませんでした。接続してからもう一度押してください"; return render(); }
    state.busy = true; render();
    try {
      const id = ls.get("dr_sheet"), name = C.colLetter(m.taskCols.name);
      const cur = await g.api(`${id}/values/${encodeURIComponent(`'タスク'!${name}${row}`)}`);
      const now = String(((cur.values || [[]])[0] || [])[0] ?? "").trim();
      if (now !== expectName) { state.writeError = "スプレッドシートの行が動いていたため、書き込みませんでした。読み込み直したので、もう一度押してください"; state.busy = false; return load(); }
      await g.api(`${id}/values/${encodeURIComponent(`'タスク'!${C.colLetter(col)}${row}`)}?valueInputOption=USER_ENTERED`, "PUT", { values: [[colKey === "done" && value ? C.sheetDate(today()) : value]] });
      state.busy = false; load();
    } catch (e) {
      r[col] = before; refreshModel(); state.busy = false;
      if (e.auth) state.needReconnect = true;
      state.writeError = "スプレッドシートに書き込めませんでした。通信を確かめて、もう一度押してください";
      render();
    }
  }
  function findTask(row) { const m = state.model; return m.openTasks.find((t) => t.row === row) || m.doneTasks.find((t) => t.row === row); }
  function toggleDone(row) {
    const t = findTask(row); if (!t || state.busy) return;
    const isDone = !!t.done; // 完了 → 取り消し（完了日を消す）、未完了 → 完了（今日の記録日を入れる）
    writeTask(row, "done", isDone ? "" : "today", t.name);
  }
  function toggleStar(row) {
    const t = findTask(row); if (!t || t.done || state.busy) return;
    writeTask(row, "state", t.state === "今日やる" ? "" : "今日やる", t.name);
  }
  async function addTask(name, cat, star) {
    const m = state.model, row = C.newTaskRow(m.taskCols, name, cat, star);
    state.raw.tasks.push(row); state.adding = false; state.writeError = null; refreshModel(); render();
    if (DEMO) return;
    if (!g.valid()) { state.raw.tasks.pop(); refreshModel(); state.needReconnect = true; state.writeError = "Google への接続が切れたため、タスクを追加できませんでした。接続してからもう一度追加してください"; return render(); }
    state.busy = true; render();
    try {
      const id = ls.get("dr_sheet");
      await g.api(`${id}/values/${encodeURIComponent(`'タスク'!A1:${C.colLetter(m.taskCols.width - 1)}`)}:append?valueInputOption=USER_ENTERED&insertDataOption=OVERWRITE`, "POST", { values: [row] });
      state.busy = false; load();
    } catch (e) {
      state.raw.tasks.pop(); refreshModel(); state.busy = false;
      if (e.auth) state.needReconnect = true;
      state.writeError = "タスクを追加できませんでした。通信を確かめて、もう一度追加してください";
      render();
    }
  }

  // ---------- 習慣のページ（S-D03。2026/12/06 の画面イメージ） ----------
  function habitPage(banners) {
    const m = state.model, t = today();
    if (state.hDay === null || state.hDay > t) state.hDay = t;
    if (state.hYM === null) { const c = C.ymdFromSerial(t); state.hYM = { y: c.y, m: c.m }; }
    const strip = C.habitStrip(m, t, state.hOff);
    if (!strip.some((x) => x.s === state.hDay)) state.hDay = t; // 前の日は7日前まで
    const d = C.habitDay(m, state.hDay, t, state.hOff);
    // 日付の帯：7日前〜今日。下の線はその日の✔の割合（カレンダーと同じ3段階）
    let h = `<div class="strip">${strip.map((x) => `<button class="${x.s === d.day ? "on" : ""}" data-day="${x.s}" aria-pressed="${x.s === d.day}" aria-label="${C.fmtMD(x.s)}">${x.dow}<b>${x.d}</b><u class="${x.cls}"></u></button>`).join("")}</div>`;
    h += banners;
    if (d.row === null) h += `<div class="banner">この日の行が「毎日の記録」にありません。スプレッドシートに日付の行を足してください</div>`;
    const off = d.row === null ? "disabled" : "";
    h += `<section class="hero">${ring(d.ok, d.total)}<p><em>${d.title}${d.isToday ? " 今日" : ""}</em><br>できた ${d.ok}・できなかった ${d.ng}・未記録 ${d.unrec}</p></section>`;
    if (d.nums.length) h += `<div class="nums">${d.nums.map((n) => `<label class="num"><span class="t">${esc(n.label)}</span><span class="v"><input type="text" inputmode="decimal" data-num="${n.idx}" aria-label="${esc(n.label)}" value="${n.value === null ? "" : n.value}" placeholder="—" ${off}><small>${esc(n.unit)}</small></span><span class="s">${esc(n.sub)}</span>${n.progress === null ? "" : `<span class="bar"><i style="width:${Math.round(n.progress * 100)}%"></i></span>`}</label>`).join("")}</div>`;
    h += `<div class="sec"><span>習慣 ${d.total}</span><button id="hPick">続ける習慣を選ぶ</button></div>`;
    if (d.habits.length) h += `<div class="tiles">${d.habits.map((x) => `<button class="tile ${x.value || ""}" data-tile="${x.idx}" aria-label="${esc(x.name)}：${x.value === "ok" ? "できた" : x.value === "ng" ? "できなかった" : "未記録"}（押すと切り替え）" ${off}>`
      + `<span class="c">${x.value === "ok" ? icon("check") : x.value === "ng" ? icon("close") : ""}</span><span class="n">${esc(x.name)}${x.value === "ng" ? "<small>できなかった</small>" : x.streak > 0 ? `<small>${esc(x.sub)}</small>` : ""}</span></button>`).join("")}</div>`;
    else h += `<div class="empty tk-empty">続ける習慣が選ばれていません。「続ける習慣を選ぶ」から選んでください</div>`;
    h += habitCalendar();
    h += sheetLink("hOpen");
    if (state.choosing) h += pickSheet();
    return h;
  }
  /** 達成のリング（できた ÷ 続ける習慣） */
  function ring(a, b) {
    const r = 32, c = 2 * Math.PI * r, len = b ? (c * a) / b : 0;
    return `<span class="ring" role="img" aria-label="${b}個中${a}個できた"><svg width="76" height="76" viewBox="0 0 76 76"><circle cx="38" cy="38" r="${r}" fill="none" style="stroke:var(--none)" stroke-width="7"/>${a ? `<circle cx="38" cy="38" r="${r}" fill="none" style="stroke:var(--accent)" stroke-width="7" stroke-linecap="round" stroke-dasharray="${len.toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 38 38)"/>` : ""}</svg><b>${a}<small>/${b}</small></b></span>`;
  }
  function habitCalendar() {
    const t = today(), cal = C.habitMonth(state.model, state.hYM.y, state.hYM.m, t, state.hOff, state.hChip);
    if (!cal.chips.includes(state.hChip)) { state.hChip = "all"; return habitCalendar(); }
    const sel = `<select id="hChip" aria-label="カレンダーに出す習慣">${cal.chips.map((c) => `<option value="${esc(c)}" ${state.hChip === c ? "selected" : ""}>${c === "all" ? "すべて" : esc(c)}</option>`).join("")}</select>`;
    const grid = `<div class="cal">${cal.cells.map((c) => c ? `<span class="d ${c.cls}${c.today ? " td" : ""}" title="${esc(c.label)}">${c.d}</span>` : "<span></span>").join("")}</div>`;
    const leg = state.hChip === "all"
      ? `<span><b class="hi"></b>8割以上</span><span><b class="lo"></b>1割以上</span><span><b class="none"></b>未記録・0</span>`
      : `<span><b class="ok"></b>できた</span><span><b class="ng"></b>できなかった</span><span><b class="none"></b>未記録</span>`;
    return `<section class="card heat"><div class="heat-h"><button id="mPrev" ${cal.canPrev ? "" : "disabled"} aria-label="前の月">${icon("chevron_left")}</button><b>${cal.title}</b><button id="mNext" ${cal.canNext ? "" : "disabled"} aria-label="次の月">${icon("chevron_right")}</button>${sel}</div>${grid}<div class="leg">${leg}</div></section>`;
  }
  function pickSheet() {
    const all = C.habitColumns(state.model).habits;
    return `<div class="sheet-bg" id="hPickClose"></div><form class="sheet" id="fPick"><h2>続ける習慣を選ぶ</h2><p class="sub" style="margin:0">選んだ習慣だけを、入力とカレンダーに出します。選ばなかった列の記録は消しません。</p>`
      + `<div class="pick">${all.map((c) => `<label class="ck"><input type="checkbox" name="keep" value="${esc(c.name)}" ${state.hOff.includes(c.name) ? "" : "checked"}>${esc(c.name)}</label>`).join("")}</div>`
      + `<div class="sheet-b"><button type="button" class="btn sec" id="hPickCancel">やめる</button><button type="submit" class="btn">保存</button></div></form>`;
  }

  // ---------- 毎日の記録の書き込み（✔／✕・数値） ----------
  /** 端末の表示を先に変え、押した順に1つずつ書く。書く前にその行の記録日を読み直し、違えば書かない（2.1、MD-11） */
  function setDaily(idx, value) {
    const m = state.model, day = state.hDay, row = m.rowOf.get(day);
    if (!row) return;
    const r = state.raw.daily[row - 1];
    while (r.length <= idx) r.push("");
    const before = r[idx];
    if (String(before ?? "") === String(value)) return;
    r[idx] = value;
    state.writeError = null; refreshModel(); render();
    if (DEMO) return;
    state.hq.push({ row, idx, value, before, day, dateCol: m.dateCol });
    runQueue();
  }
  async function runQueue() {
    if (state.hRunning) return;
    state.hRunning = true;
    const revertAll = (msg) => {
      state.hq.slice().reverse().forEach((j) => { const r = state.raw.daily[j.row - 1]; if (r) r[j.idx] = j.before; });
      state.hq = []; state.writeError = msg; refreshModel();
    };
    try {
      while (state.hq.length) {
        const j = state.hq[0];
        if (!g.valid()) { state.needReconnect = true; revertAll("Google への接続が切れたため、スプレッドシートに書き込めませんでした。接続してからもう一度押してください"); break; }
        const id = ls.get("dr_sheet");
        try {
          const cur = await g.api(`${id}/values/${encodeURIComponent(`'毎日の記録'!${C.colLetter(j.dateCol)}${j.row}`)}?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER`);
          if (C.parseDate(((cur.values || [[]])[0] || [])[0]) !== j.day) { revertAll("スプレッドシートの行が動いていたため、書き込みませんでした。読み込み直したので、もう一度押してください"); break; }
          await g.api(`${id}/values/${encodeURIComponent(`'毎日の記録'!${C.colLetter(j.idx)}${j.row}`)}?valueInputOption=USER_ENTERED`, "PUT", { values: [[j.value]] });
          state.hq.shift();
        } catch (e) {
          if (e.auth) state.needReconnect = true;
          revertAll("スプレッドシートに書き込めませんでした。通信を確かめて、もう一度押してください"); break;
        }
      }
    } finally { state.hRunning = false; }
    render();
    const err = state.writeError; await load(); if (err) { state.writeError = err; render(); }
  }
  /** タイルを押すと 未記録 → できた → できなかった → 未記録 と切り替える（A案） */
  function tapTile(idx) {
    const row = state.model.rowOf.get(state.hDay); if (!row) return;
    setDaily(idx, C.nextHabitValue(String((state.raw.daily[row - 1] || [])[idx] ?? "").trim()));
  }
  function enterNum(el) {
    const v = C.parseNumInput(el.value);
    if (v === null) { state.writeError = "数値で入れてください（例：79.2）"; render(); return; }
    setDaily(+el.dataset.num, v);
  }
  /** 毎日の記録でその日の行（なければ前の最も近い日の行） */
  const dailyRowOf = (day) => (state.model && !state.model.missing ? C.dailyRow(state.model, day) : null);
  /** 毎日の記録の指定した行を開く（行がなければシートの先頭） */
  function openDailyRow(row) {
    if (DEMO) { state.notice = "入力例ではスプレッドシートを開けません"; render(); return; }
    const id = ls.get("dr_sheet"), gid = ls.get("dr_gid");
    let url = `https://docs.google.com/spreadsheets/d/${id}/edit`;
    if (gid !== null) url += `#gid=${gid}` + (row ? `&range=A${row}` : "");
    state.openedSheet = true;
    window.open(url, "_blank", "noopener");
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
    return `<svg width="100%" height="56" viewBox="0 0 330 56" role="img" aria-label="その週の推移"><line x1="0" y1="${y(target)}" x2="330" y2="${y(target)}" style="stroke:var(--sub)" stroke-dasharray="4 4"/><polyline fill="none" style="stroke:var(--accent)" stroke-width="2.5" points="${points.map((p) => `${xx(p.i)},${y(p.v)}`).join(" ")}"/>${points.map((p) => `<circle cx="${xx(p.i)}" cy="${y(p.v)}" r="3" style="fill:var(--accent)"/>`).join("")}</svg>`;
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
    if (c.done) h += `<div class="goal-done">${esc(c.done)}</div>`;
    return `<section class="card">${h}</section>`;
  }
  function planCard(p) { return `<section class="card plan"><div class="q"><span>予定</span></div>${p.map((x) => `<div class="it"><b>${esc(x.date)}</b>${esc(x.name)}</div>`).join("")}</section>`; }

  function renderSetup() {
    $app.innerHTML = `<div class="center"><h1 style="font-size:20px;margin-bottom:12px">DailyRunner</h1>Google にログインし、スプレッドシート「Daily Runner データ」を選んでください。<br><button class="btn" id="bSetup">${icon("login")}ログインして選ぶ</button><br><button class="btn sec" id="bDemo">入力例で試す</button></div>`;
    document.getElementById("bSetup").onclick = async () => {
      try {
        await g.connect(true);
        const id = await g.pick(); if (!id) return;
        ls.set("dr_sheet", id);
        await saveGids(id);
        render(); load();
      } catch (e) { alertBanner("ログインまたはファイルの選択ができませんでした。もう一度お試しください"); }
    };
    document.getElementById("bDemo").onclick = () => { location.search = "?demo=1"; };
  }
  function alertBanner(t) { const o = document.getElementById("setupMsg"); if (o) o.remove(); $app.insertAdjacentHTML("afterbegin", `<div class="banner" id="setupMsg" style="margin-top:12px">${esc(t)}</div>`); }

  function bind() {
    const on = (id, fn) => { const e = document.getElementById(id); if (e) e.onclick = fn; };
    on("bRefresh", () => { state.writeError = null; load(); });
    on("bPrev", () => { state.ws -= 7; render(); });
    on("bNext", () => { state.ws += 7; render(); });
    on("bReconnect", async () => { try { await g.connect(false); state.needReconnect = false; load(); } catch { /* 閉じられた */ } });
    on("bOpen", () => openDailyRow(dailyRowOf(today())));
    on("bOpenTasks", () => openTaskSheet(null));
    on("bAdd", () => { state.adding = true; render(); const i = document.getElementById("iName"); if (i) i.focus(); });
    on("bAddClose", () => { state.adding = false; render(); });
    on("bAddCancel", () => { state.adding = false; render(); });
    const f = document.getElementById("fAdd");
    if (f) f.onsubmit = (e) => { e.preventDefault(); const n = document.getElementById("iName").value.trim(); if (!n) return; addTask(n, document.getElementById("iCat").value.trim(), document.getElementById("iStar").checked); };
    $app.querySelectorAll("[data-page]").forEach((b) => { b.onclick = () => goPage(b.dataset.page); });
    $app.querySelectorAll("[data-filter]").forEach((b) => { b.onclick = () => { state.filter = b.dataset.filter; state.sel = null; render(); }; });
    $app.querySelectorAll("[data-done]").forEach((b) => { b.onclick = (e) => { e.stopPropagation(); toggleDone(+b.dataset.done); }; });
    $app.querySelectorAll("[data-star]").forEach((b) => { b.onclick = (e) => { e.stopPropagation(); toggleStar(+b.dataset.star); }; });
    $app.querySelectorAll("[data-sel]").forEach((a) => { if (a.dataset.sel) a.onclick = (e) => { if (e.target.closest("a")) return; state.sel = +a.dataset.sel; render(); }; });
    $app.querySelectorAll("[data-ai]").forEach((b) => { b.onclick = () => askAI(b.dataset.ai); });
    // 習慣のページ
    $app.querySelectorAll("[data-day]").forEach((b) => { b.onclick = () => { state.hDay = +b.dataset.day; state.writeError = null; render(); }; });
    const moveMonth = (n) => { let { y, m } = state.hYM; m += n; if (m < 1) { m = 12; y--; } if (m > 12) { m = 1; y++; } state.hYM = { y, m }; render(); };
    on("mPrev", () => moveMonth(-1));
    on("mNext", () => moveMonth(1));
    on("hPick", () => { state.choosing = true; render(); });
    on("hPickClose", () => { state.choosing = false; render(); });
    on("hPickCancel", () => { state.choosing = false; render(); });
    on("hOpen", () => openDailyRow(dailyRowOf(state.hDay)));
    const fp = document.getElementById("fPick");
    if (fp) fp.onsubmit = (e) => {
      e.preventDefault();
      state.hOff = [...fp.querySelectorAll("input[name=keep]")].filter((i) => !i.checked).map((i) => i.value);
      ls.set("dr_habit_off", JSON.stringify(state.hOff)); state.choosing = false; render();
    };
    const hc = document.getElementById("hChip");
    if (hc) hc.onchange = () => { state.hChip = hc.value; render(); };
    $app.querySelectorAll("[data-tile]").forEach((b) => { b.onclick = () => tapTile(+b.dataset.tile); });
    $app.querySelectorAll("[data-num]").forEach((i) => {
      i.onchange = () => enterNum(i); // 欄から離れたとき（Enter を含む）に書く
      i.onkeydown = (e) => { if (e.key === "Enter") i.blur(); };
    });
  }
  /** ページを移る。URL の #review／#tasks／#habits を変え、戻るボタンでも戻れるようにする */
  function goPage(p) {
    if (!PAGES.includes(p) || p === state.page) return;
    location.hash = "#" + p;
  }
  window.addEventListener("hashchange", () => { const p = pageFromHash(); if (p !== state.page) { state.page = p; render(); window.scrollTo(0, 0); } });
  // 左右にスワイプしてページを移る（横の動きが縦より大きいときだけ）
  let touch = null;
  $app.addEventListener("touchstart", (e) => { if (state.adding || state.choosing) { touch = null; return; } const t = e.touches[0]; touch = { x: t.clientX, y: t.clientY }; }, { passive: true });
  $app.addEventListener("touchend", (e) => {
    if (!touch) return;
    const t = e.changedTouches[0], dx = t.clientX - touch.x, dy = t.clientY - touch.y; touch = null;
    if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    const i = PAGES.indexOf(state.page) + (dx < 0 ? 1 : -1);
    if (PAGES[i]) goPage(PAGES[i]);
  }, { passive: true });
  /** タスクシートの指定した行を開く（行がなければシートの先頭） */
  function openTaskSheet(row) {
    if (DEMO) { state.notice = "入力例ではスプレッドシートを開けません"; render(); return; }
    const id = ls.get("dr_sheet"), gid = ls.get("dr_gid_tasks");
    let url = `https://docs.google.com/spreadsheets/d/${id}/edit`;
    if (gid !== null) url += `#gid=${gid}` + (row ? `&range=A${row}` : "");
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
