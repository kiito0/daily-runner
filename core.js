/* DailyRunner Ver1：集計ロジック（DR-SPEC-002 の第3章・5.3）
 * 画面や通信に依存しない純粋な関数だけを置く。ブラウザと Node の両方で動く。
 * 日付はすべて Sheets の通し番号（1899/12/30 を 0 とする日数）の整数で扱う。 */
(function (root) {
  "use strict";
  const DOW = ["月", "火", "水", "木", "金", "土", "日"];
  const HABIT_OK = "✔", HABIT_NG = "✕";
  const GOAL_TYPES = ["減らす", "増やす", "合計", "回数", "予定"];
  const EXCLUDED = ["記録日", "曜日", "メモ"];

  // ---------- 日付 ----------
  const EPOCH = Date.UTC(1899, 11, 30);
  const serialFromYMD = (y, m, d) => Math.round((Date.UTC(y, m - 1, d) - EPOCH) / 86400000);
  const ymdFromSerial = (s) => { const t = new Date(EPOCH + s * 86400000); return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() }; };
  const dowIndex = (s) => (((s + 5) % 7) + 7) % 7; // 月=0 … 日=6（1899/12/30 は土曜）
  const weekStart = (s) => s - dowIndex(s);
  /** 記録日：端末の時刻から4時間引いた日付（共通仕様 3.2） */
  function recordDay(date) {
    const t = new Date(date.getTime() - 4 * 3600 * 1000);
    return serialFromYMD(t.getFullYear(), t.getMonth() + 1, t.getDate());
  }
  /** 日付として読める値を通し番号に。読めなければ null */
  function parseDate(v) {
    if (typeof v === "number" && isFinite(v)) return Math.floor(v);
    if (typeof v === "string") {
      const m = v.trim().match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
      if (m) {
        const y = +m[1], mo = +m[2], d = +m[3];
        const s = serialFromYMD(y, mo, d), c = ymdFromSerial(s);
        if (c.y === y && c.m === mo && c.d === d) return s;
      }
    }
    return null;
  }
  const isBlank = (v) => v === undefined || v === null || (typeof v === "string" && v.trim() === "");
  function toNumber(v) {
    if (typeof v === "number" && isFinite(v)) return v;
    if (typeof v === "string" && v.trim() !== "" && isFinite(Number(v.trim()))) return Number(v.trim());
    return null;
  }

  // ---------- 表示用 ----------
  const round1 = (x) => Math.round((x + Number.EPSILON * Math.sign(x)) * 10) / 10;
  const f1 = (x) => round1(x).toFixed(1);
  const fmtMD = (s) => { const c = ymdFromSerial(s); return `${c.m}/${c.d}（${DOW[dowIndex(s)]}）`; };
  const fmtYMD = (s) => { const c = ymdFromSerial(s); return `${c.y}/${String(c.m).padStart(2, "0")}/${String(c.d).padStart(2, "0")}（${DOW[dowIndex(s)]}）`; };
  const unitOf = (header) => { const m = String(header).match(/[（(]([^（）()]+)[）)]\s*$/); return m ? m[1] : ""; };
  const fmtVal = (x, unit) => (unit === "回" ? String(Math.round(x)) : f1(x)) + unit;
  /** 目標の値は入力したとおりに出す（76 は 76、76.5 は 76.5） */
  const fmtTarget = (x, unit) => (Number.isInteger(x) ? String(x) : f1(x)) + unit;

  // ---------- 読み込んだ値をモデルに ----------
  /** raw = { daily, tasks, goals }：各シートの2次元配列（1行目が見出し） */
  function buildModel(raw) {
    const unreadable = [];
    const missing = [];
    ["daily", "tasks", "goals"].forEach((k) => { if (!raw[k]) missing.push({ daily: "毎日の記録", tasks: "タスク", goals: "目標" }[k]); });
    if (missing.length) return { missing };

    // 毎日の記録
    const dHead = (raw.daily[0] || []).map((h) => String(h ?? "").trim());
    const dateCol = dHead.indexOf("記録日") >= 0 ? dHead.indexOf("記録日") : 0;
    const counts = {};
    dHead.forEach((h) => { if (h) counts[h] = (counts[h] || 0) + 1; });
    const cols = []; // {idx, name, dup, type}
    dHead.forEach((h, i) => { if (h && i !== dateCol && !EXCLUDED.includes(h)) cols.push({ idx: i, name: h, dup: counts[h] > 1 }); });
    const rows = raw.daily.slice(1);
    // 列の種類：数値が1つでもあれば数値の列、それ以外は習慣の列（3.2）
    // 値がまだない列は「空」とし、どちらの種類としても扱う（実装時に追加した決まり）
    cols.forEach((c) => {
      if (rows.some((r) => toNumber(r[c.idx]) !== null)) c.type = "数値";
      else if (rows.some((r) => !isBlank(r[c.idx]))) c.type = "習慣";
      else c.type = "空";
    });
    const days = new Map(); // serial -> {name: value}
    const rowOf = new Map(); // serial -> シートの行番号（S-D03 で書き込む行。同じ日付が2行あれば最初の行）
    let firstDate = null;
    rows.forEach((r, i) => {
      const s = parseDate(r[dateCol]);
      if (s === null) return;
      if (firstDate === null || s < firstDate) firstDate = s;
      if (!rowOf.has(s)) rowOf.set(s, i + 2);
      const rec = days.get(s) || {};
      cols.forEach((c) => {
        const v = r[c.idx];
        if (isBlank(v)) return;
        if (c.type === "数値") {
          const n = toNumber(v);
          if (n === null) unreadable.push({ sheet: "毎日の記録", row: i + 2, header: c.name }); else rec[c.name] = n;
        } else {
          const t = String(v).trim();
          if (t === HABIT_OK || t === HABIT_NG) rec[c.name] = t; else unreadable.push({ sheet: "毎日の記録", row: i + 2, header: c.name });
        }
      });
      days.set(s, rec);
    });

    // タスク（3.3）：完了は完了日だけで決める。状態は「今日やる」「保留」か空欄
    const tHead = (raw.tasks[0] || []).map((h) => String(h ?? "").trim());
    const ti = (n, d) => (tHead.indexOf(n) >= 0 ? tHead.indexOf(n) : d);
    const cName = ti("タスク名", 0), cCat = ti("分類", -1), cState = ti("状態", -1), cDone = ti("完了日", -1), cDue = ti("期限", -1), cMemo = ti("メモ", -1);
    const cell = (r, c) => (c < 0 ? undefined : r[c]);
    const text = (r, c) => String(cell(r, c) ?? "").trim();
    const doneDates = [];
    const doneTasks = []; // 完了日のある行（S-D02 で今日完了したものを灰色で残す）
    const openTasks = []; // 残っているタスク：タスク名があり、完了日がない行（2.2 I-06）
    raw.tasks.slice(1).forEach((r, i) => {
      if (!r || r.every(isBlank)) return;
      const row = i + 2, v = cell(r, cDone);
      if (!isBlank(v)) {
        const s = parseDate(v);
        if (s === null) unreadable.push({ sheet: "タスク", row, header: "完了日" });
        else { doneDates.push(s); const nm = text(r, cName); if (nm) doneTasks.push({ row, name: nm, cat: text(r, cCat), state: text(r, cState), due: null, memo: text(r, cMemo), done: s }); }
        return;
      }
      const name = text(r, cName);
      if (!name) return;
      const st = text(r, cState);
      const dv = cell(r, cDue);
      let due = null;
      if (!isBlank(dv)) { due = parseDate(dv); if (due === null) unreadable.push({ sheet: "タスク", row, header: "期限" }); }
      openTasks.push({ row, name, cat: text(r, cCat), state: st === "今日やる" || st === "保留" ? st : "", due, memo: text(r, cMemo) });
    });
    const remaining = openTasks.length, todayDo = openTasks.filter((t) => t.state === "今日やる").length;

    // 目標
    const gHead = (raw.goals[0] || []).map((h) => String(h ?? "").trim());
    const gi = (n) => gHead.indexOf(n);
    const goals = [];
    raw.goals.slice(1).forEach((r, i) => {
      const name = String(r[gi("名前")] ?? "").trim();
      if (!name) return;
      const g = { row: i + 2, name, type: String(r[gi("種類")] ?? "").trim(), column: String(r[gi("見る列")] ?? "").trim(),
        target: toNumber(r[gi("目標")]), start: parseDate(r[gi("開始日")]), deadline: parseDate(r[gi("期限")]) };
      g.error = goalError(g, cols);
      goals.push(g);
    });
    const taskCols = { name: cName, cat: cCat, state: cState, done: cDone, width: Math.max(tHead.length, 1) };
    return { cols, days, rowOf, dateCol, firstDate, doneDates, remaining, todayDo, openTasks, doneTasks, taskCols, goals, unreadable };
  }

  /** 毎日の記録で、その日の行番号（「スプレッドシートで開く」用）。その日の行がなければ、その日より前で最も近い日の行。どちらもなければ null */
  function dailyRow(model, s) {
    let best = null;
    model.rowOf.forEach((row, d) => { if (d <= s && (best === null || d > best)) best = d; });
    return best === null ? null : model.rowOf.get(best);
  }

  /** 3.6 の確認。誤りがなければ null、あれば MD-05 の理由 */
  function goalError(g, cols) {
    if (!GOAL_TYPES.includes(g.type)) return `種類「${g.type}」はありません`;
    if (g.type === "予定") return g.deadline === null ? "開始日と期限を日付で入れてください" : null;
    const hit = cols.filter((c) => c.name === g.column);
    if (hit.length === 0) return `見る列「${g.column}」が毎日の記録にありません`;
    if (hit[0].dup) return `見る列「${g.column}」が2つあります`;
    const need = g.type === "回数" ? "習慣" : "数値";
    if (hit[0].type !== need && hit[0].type !== "空") return `見る列「${g.column}」はこの種類には使えません`;
    if (g.target === null) return "目標を数値で入れてください";
    if (g.start === null || g.deadline === null || g.start > g.deadline) return "開始日と期限を日付で入れてください";
    return null;
  }

  // ---------- 1週間分の表示内容 ----------
  function weekView(model, ws, today) {
    const we = ws + 6;
    const isCurrent = ws <= today && today <= we;
    const end = isCurrent ? today : we;
    const n = end - ws + 1;
    const pws = ws - 7, pend = isCurrent ? pws + n - 1 : ws - 1;
    const cmpLabel = isCurrent ? "先週の同じ曜日まで" : "先週";
    const minWs = model.firstDate === null ? weekStart(today) : weekStart(model.firstDate);
    const v = {
      ws, we, isCurrent, today, daysShown: n,
      header: `${fmtMD(ws)}〜${fmtMD(we)}`, sub: isCurrent ? `今日までの${n}日間` : "",
      canPrev: ws > minWs, canNext: ws < weekStart(today),
      unreadable: model.unreadable.length ? { count: model.unreadable.length, first: model.unreadable[0] } : null,
    };

    // タスク
    const perDay = DOW.map((_, i) => (ws + i > end ? null : model.doneDates.filter((s) => s === ws + i).length));
    const total = perDay.reduce((a, x) => a + (x || 0), 0);
    const prevTotal = model.doneDates.filter((s) => s >= pws && s <= pend).length;
    v.task = { perDay, total, cmp: `${cmpLabel} ${prevTotal}件` };

    // 習慣
    const habitCols = model.cols.filter((c) => c.type !== "数値" && !c.dup);
    const inRange = (a, b, fn) => { for (let s = a; s <= b; s++) fn(s, model.days.get(s) || {}); };
    const rateOf = (a, b) => {
      let ok = 0, ng = 0, rec = 0;
      inRange(a, b, (s, r) => { let any = false; habitCols.forEach((c) => { if (r[c.name] === HABIT_OK) { ok++; any = true; } else if (r[c.name] === HABIT_NG) { ng++; any = true; } }); if (any) rec++; });
      return { ok, ng, rec, rate: ok + ng ? Math.round((ok / (ok + ng)) * 100) : null };
    };
    const cur = rateOf(ws, end), prev = rateOf(pws, pend);
    const rowsH = habitCols.map((c) => {
      const cells = DOW.map((_, i) => { const s = ws + i; if (s > end) return "f"; const x = (model.days.get(s) || {})[c.name]; return x === HABIT_OK ? "o" : x === HABIT_NG ? "x" : "-"; });
      return { name: c.name, cells };
    }).filter((r) => r.cells.some((x) => x === "o" || x === "x"));
    v.habit = cur.rec === 0 ? { empty: true } : { empty: false, days: cur.rec, rate: cur.rate, cmp: prev.rate === null ? "" : `${cmpLabel} ${prev.rate}%`, rows: rowsH };

    // 目標（行の順）。予定は最後に1枚
    v.goals = [];
    model.goals.forEach((g) => {
      if (g.type === "予定" && !g.error) return;
      if (g.error) { v.goals.push({ name: g.name, error: g.error }); return; }
      if (!(g.start <= we && g.deadline >= ws)) return; // 週と重ならない行は出さない
      v.goals.push(goalCard(model, g, ws, end));
    });
    const plans = model.goals.filter((g) => g.type === "予定" && !g.error && g.deadline >= today)
      .sort((a, b) => a.deadline - b.deadline || a.row - b.row).slice(0, 5);
    v.plan = plans.length ? plans.map((g) => ({ date: fmtYMD(g.deadline), name: g.name })) : null;
    return v;
  }

  function goalCard(model, g, ws, end) {
    const col = model.cols.find((c) => c.name === g.column);
    const unit = g.type === "回数" ? "回" : unitOf(col.name);
    const base = Math.min(end, g.deadline);
    const card = { name: g.name, type: g.type, deadlineLabel: `期限 ${fmtMD(g.deadline).replace(/（.）/, "")}`, unit };
    const val = (s) => (model.days.get(s) || {})[g.column];
    let value = null, reached = false;
    if (g.type === "減らす" || g.type === "増やす") {
      let last = null, lastDate = null; const points = []; let inWeek = false;
      for (let s = g.start; s <= base; s++) { const x = val(s); if (typeof x === "number") { last = x; lastDate = s; if (s >= ws) { inWeek = true; points.push({ i: s - ws, v: x }); } } }
      if (last === null) return Object.assign(card, { empty: true, lastRecord: null });
      value = last;
      card.points = points; card.target = g.target;
      if (!inWeek) { card.empty = true; card.lastRecord = `最後の記録：${fmtMD(lastDate)} ${f1(last)}${unit}`; }
      else {
        let pl = null; for (let s = Math.max(g.start, ws - 7); s <= ws - 1; s++) { const x = val(s); if (typeof x === "number") pl = x; }
        if (pl !== null) { const d = round1(value - pl); card.diff = d === 0 ? "先週の最後の記録と同じ" : `先週の最後の記録より ${f1(Math.abs(d))}${unit} ${d < 0 ? "減" : "増"}`; }
      }
      reached = g.type === "減らす" ? value <= g.target : value >= g.target;
      card.valueText = `${f1(value)}${unit}`;
      card.main = reached ? `目標 ${fmtTarget(g.target, unit)}` : `目標 ${fmtTarget(g.target, unit)} まで あと ${fmtVal(Math.abs(g.target - value), unit)}`;
    } else {
      value = 0;
      for (let s = g.start; s <= base; s++) { const x = val(s); if (g.type === "合計" && typeof x === "number") value += x; if (g.type === "回数" && x === HABIT_OK) value += 1; }
      reached = value >= g.target;
      card.valueText = fmtVal(value, unit);
      card.main = reached ? `／ 目標 ${fmtTarget(g.target, unit)}` : `／ 目標 ${fmtTarget(g.target, unit)}　あと ${fmtVal(g.target - value, unit)}`;
      card.progress = Math.max(0, Math.min(1, value / g.target));
    }
    card.value = value; card.reached = reached;
    if (reached) card.done = "目標に届きました";
    else if (base < g.deadline) {
      const days = g.deadline - base;
      const rest = g.type === "減らす" || g.type === "増やす" ? Math.abs(g.target - value) : g.target - value;
      card.pace = days < 7 ? `残り ${days}日で あと ${fmtVal(rest, unit)}` : `残り ${f1(days / 7)}週、1週間あたり ${unit === "回" ? f1(rest / (days / 7)) + "回" : fmtVal(rest / (days / 7), unit)}`;
    }
    return card;
  }

  // ---------- タスクのページ（S-D02） ----------
  /** フィルタ（"today"＝★今日やる、"all"＝すべて、"cat:〈分類〉"）で絞ったタスクの一覧。
   * 並び：★今日やる → 状態が空欄 → 保留、その中は期限の近い順（期限なしは後ろ）→ 行の順。
   * 今日完了したタスクは、完了を取り消せるように最後に灰色で残す */
  function taskList(model, today, filter) {
    const rank = { "今日やる": 0, "": 1, "保留": 2 };
    const match = (t) => filter === "today" ? t.state === "今日やる" : filter && filter.startsWith("cat:") ? t.cat === filter.slice(4) : true;
    const meta = (t) => {
      const m = t.cat ? [t.cat] : [];
      if (t.state === "保留") m.push("保留");
      if (t.due !== null && t.due !== undefined) m.push(t.due === today ? "期限 今日" : t.due < today ? `期限切れ ${fmtMD(t.due)}` : `期限 ${fmtMD(t.due)}`);
      if (t.memo) { const first = t.memo.split(/\r?\n/).find((x) => x.trim()) || ""; m.push(`メモ：${first.length > 30 ? first.slice(0, 30) + "…" : first}`); }
      return m.join(" · ");
    };
    const open = model.openTasks.filter(match)
      .sort((a, b) => rank[a.state] - rank[b.state] || (a.due ?? Infinity) - (b.due ?? Infinity) || a.row - b.row)
      .map((t) => ({ row: t.row, name: t.name, cat: t.cat, memo: t.memo, due: t.due, star: t.state === "今日やる", done: false, overdue: t.due !== null && t.due < today, meta: meta(t) }));
    const done = model.doneTasks.filter((t) => t.done === today && match(t)).sort((a, b) => a.row - b.row)
      .map((t) => ({ row: t.row, name: t.name, cat: t.cat, memo: t.memo, due: null, star: t.state === "今日やる", done: true, overdue: false, meta: `完了 ${fmtMD(t.done)}` }));
    const cats = [];
    model.openTasks.forEach((t) => { if (t.cat && !cats.includes(t.cat)) cats.push(t.cat); });
    return { items: open.concat(done), cats, todayDo: model.todayDo, remaining: model.remaining };
  }
  /** 「アドバイスをもらう」「タスクを分解する」で Claude に渡す文章。メモは500字まで */
  function aiPrompt(t, kind) {
    const ask = kind === "split"
      ? "次のタスクを、15分ずつで終わる具体的な手順に分解してください。最初にやる1つ目をはっきりさせてください。"
      : "次のタスクを進めたいです。進め方のアドバイスと、まずやるべき次のアクションを教えてください。";
    const lines = [ask, "", `タスク：${t.name}`];
    if (t.cat) lines.push(`分類：${t.cat}`);
    if (t.due !== null && t.due !== undefined) lines.push(`期限：${fmtYMD(t.due)}`);
    if (t.memo) lines.push(`メモ：${t.memo.length > 500 ? t.memo.slice(0, 500) + "…" : t.memo}`);
    return lines.join("\n");
  }
  /** シートに書く日付の文字（例：2026/12/05）。USER_ENTERED で日付として入る */
  const sheetDate = (s) => { const c = ymdFromSerial(s); return `${c.y}/${String(c.m).padStart(2, "0")}/${String(c.d).padStart(2, "0")}`; };
  /** 列の番号（0 から）を A1 表記の列名に */
  const colLetter = (i) => { let s = ""; i += 1; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
  /** 新しいタスクの1行（見出しの並びに合わせる） */
  function newTaskRow(cols, name, cat, star) {
    const r = new Array(cols.width).fill("");
    r[cols.name] = name;
    if (cols.cat >= 0 && cat) r[cols.cat] = cat;
    if (cols.state >= 0 && star) r[cols.state] = "今日やる";
    return r;
  }

  // ---------- 習慣のページ（S-D03、DR-SPEC-002 2.4） ----------
  /** S-D03 に出す列。数値の列と、習慣の列（列の順）。同じ見出しが2つある列は出さない。
   * 値がまだない列は、見出しの最後に（単位）があれば数値の列、なければ習慣の列 */
  function habitColumns(model) {
    const ok = model.cols.filter((c) => !c.dup);
    const isNum = (c) => c.type === "数値" || (c.type === "空" && unitOf(c.name) !== "");
    return { nums: ok.filter(isNum), habits: ok.filter((c) => !isNum(c)) };
  }
  /** 続ける習慣：続けない習慣の名前（端末に保存）を除いたもの。新しく足した列は「続ける」になる */
  const keptHabits = (model, off) => habitColumns(model).habits.filter((c) => !(off || []).includes(c.name));
  /** 連続日数：その日から前へ✔が続く日数。今日がまだ未記録なら昨日から数える。✕と未記録で切れる */
  function streak(model, name, day, today) {
    const at = (s) => (model.days.get(s) || {})[name];
    let s = day;
    if (day === today && at(day) === undefined) s = day - 1;
    let n = 0;
    while (at(s) === HABIT_OK) { n++; s--; }
    return n;
  }
  /** 習慣のページで、ある日に入れる内容 */
  function habitDay(model, day, today, off) {
    const { nums } = habitColumns(model), kept = keptHabits(model, off);
    const rec = model.days.get(day) || {};
    const lowest = model.firstDate === null ? today : Math.max(model.firstDate, today - 7);
    const numRows = nums.map((c) => {
      const unit = unitOf(c.name), label = c.name.replace(/\s*[（(][^（）()]+[）)]\s*$/, "");
      const v = rec[c.name];
      // その列を見る「合計」の目標があれば合計と目標、なければ前回の記録
      const g = model.goals.find((x) => !x.error && x.type === "合計" && x.column === c.name && x.start <= day);
      let sub, progress = null;
      if (g) {
        let sum = 0; for (let s = g.start; s <= Math.min(day, g.deadline); s++) { const x = (model.days.get(s) || {})[c.name]; if (typeof x === "number") sum += x; }
        sub = `合計 ${fmtVal(sum, unit)} ／ 目標 ${fmtTarget(g.target, unit)}`;
        progress = Math.max(0, Math.min(1, sum / g.target));
      } else {
        let last = null; for (let s = day - 1; model.firstDate !== null && s >= model.firstDate; s--) { const x = (model.days.get(s) || {})[c.name]; if (typeof x === "number") { last = s; break; } }
        sub = last === null ? "前回の記録なし" : `前回 ${f1(model.days.get(last)[c.name])}${unit}（${fmtMD(last).replace(/（.）/, "")}）`;
      }
      return { name: c.name, idx: c.idx, label, unit, value: typeof v === "number" ? v : null, sub, progress };
    });
    const habits = kept.map((c) => {
      const v = rec[c.name], n = streak(model, c.name, day, today);
      return { name: c.name, idx: c.idx, value: v === HABIT_OK ? "ok" : v === HABIT_NG ? "ng" : null, streak: n, sub: n > 0 ? `連続 ${n}日` : v === undefined ? "未記録" : "連続 0日" };
    });
    const ok = habits.filter((h) => h.value === "ok").length, ng = habits.filter((h) => h.value === "ng").length;
    return {
      day, row: model.rowOf.has(day) ? model.rowOf.get(day) : null, isToday: day === today,
      title: fmtMD(day), canPrev: day > lowest, canNext: day < today,
      nums: numRows, habits, goal: habitGoal(habits.length), ok, ng, unrec: habits.length - ok - ng, total: habits.length, allHabits: habitColumns(model).habits.length,
    };
  }
  /** 月のカレンダー（月曜始まり）。chip は "all" か習慣の名前 */
  function habitMonth(model, y, m, today, off, chip) {
    const kept = keptHabits(model, off), first = serialFromYMD(y, m, 1), last = serialFromYMD(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1, 1) - 1;
    const cells = [];
    for (let i = 0; i < dowIndex(first); i++) cells.push(null);
    for (let s = first; s <= last; s++) {
      const r = model.days.get(s) || {};
      let cls, label;
      if (s > today) { cls = "f"; label = ""; }
      else if (chip === "all") {
        const n = kept.filter((c) => r[c.name] === HABIT_OK).length;
        cls = dayClass(n, kept.length); label = `${n}/${habitGoal(kept.length)} できた（目安）`;
      } else {
        const x = r[chip]; cls = x === HABIT_OK ? "ok" : x === HABIT_NG ? "ng" : "none"; label = x === HABIT_OK ? "できた" : x === HABIT_NG ? "できなかった" : "未記録";
      }
      cells.push({ s, d: s - first + 1, cls, label, today: s === today });
    }
    const minYM = model.firstDate === null ? null : ymdFromSerial(model.firstDate), t = ymdFromSerial(today);
    const ym = y * 12 + m;
    return { title: `${y}年${m}月`, cells, canPrev: minYM !== null && ym > minYM.y * 12 + minYM.m, canNext: ym < t.y * 12 + t.m, chips: ["all"].concat(kept.map((c) => c.name)) };
  }
  /** 1日の目安：続ける習慣の半分（2.9）。全部を毎日やる前提ではないため。
   * 端数は切り上げる（5個なら3個）。切り捨てだと1個のとき目安が0になり、達成の意味がなくなるため */
  const habitGoal = (n) => Math.ceil(n / 2);
  /** 日の色：目安に届いた＝hi、1つ以上＝lo、0・未記録＝none */
  const dayClass = (n, kept) => (kept && n >= habitGoal(kept) ? "hi" : n >= 1 ? "lo" : "none");
  /** 日付の帯（A案）：入れられる日（7日前〜今日）。それぞれの日の✔の割合を、カレンダーと同じ3段階で返す */
  function habitStrip(model, today, off) {
    const kept = keptHabits(model, off), lowest = model.firstDate === null ? today : Math.max(model.firstDate, today - 7), out = [];
    for (let s = Math.min(lowest, today); s <= today; s++) {
      const r = model.days.get(s) || {}, n = kept.filter((c) => r[c.name] === HABIT_OK).length;
      out.push({ s, dow: DOW[dowIndex(s)], d: ymdFromSerial(s).d, cls: dayClass(n, kept.length) });
    }
    return out;
  }
  /** タイルを押したときの次の値：未記録 → できた（✔） → できなかった（✕） → 未記録 */
  const nextHabitValue = (cur) => (cur === HABIT_OK ? HABIT_NG : cur === HABIT_NG ? "" : HABIT_OK);
  /** 数値の欄に入れた文字を読む。全角の数字は読む。空なら ""（消す）、読めなければ null（MD-12） */
  function parseNumInput(t) {
    const x = String(t ?? "").replace(/[０-９．]/g, (c) => (c === "．" ? "." : String.fromCharCode(c.charCodeAt(0) - 0xfee0))).trim();
    if (x === "") return "";
    if (!/^\d+(\.\d+)?$/.test(x)) return null;
    const n = Number(x);
    return n < 1000 ? n : null;
  }

  const api = { DOW, dailyRow, habitColumns, keptHabits, streak, habitGoal, habitDay, habitMonth, habitStrip, nextHabitValue, parseNumInput, serialFromYMD, ymdFromSerial, dowIndex, weekStart, recordDay, parseDate, buildModel, weekView, taskList, aiPrompt, sheetDate, colLetter, newTaskRow, fmtMD, fmtYMD, round1 };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.DRCore = api;
})(typeof window !== "undefined" ? window : globalThis);
