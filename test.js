// 受入テストのうち、集計に関わるものを入力例で自動確認する（DR-SPEC-002 9.2）
const C = require("./core.js");
require("./demo-data.js");
const clone = () => JSON.parse(JSON.stringify(globalThis.DR_DEMO));
const S = (y, m, d) => C.serialFromYMD(y, m, d);
let pass = 0, fail = 0;
const eq = (id, got, exp) => { const ok = JSON.stringify(got) === JSON.stringify(exp); ok ? pass++ : fail++; console.log(`${ok ? "OK  " : "NG  "}${id}  ${ok ? "" : "got=" + JSON.stringify(got) + " exp=" + JSON.stringify(exp)}`); };
const view = (raw, today, ws) => { const m = C.buildModel(raw); return C.weekView(m, ws ?? C.weekStart(today), today); };
const goal = (v, name) => v.goals.find((g) => g.name === name);
const T15 = S(2026, 11, 15), T12 = S(2026, 11, 12);

let v = view(clone(), T15);
eq("TD-02 週の表示", [v.header, v.sub, v.canNext], ["11/9（月）〜11/15（日）", "今日までの7日間", false]);
eq("TD-03 移動の範囲", [view(clone(), T15, S(2026, 10, 26)).header, view(clone(), T15, S(2026, 10, 26)).canPrev, v.canPrev], ["10/26（月）〜11/1（日）", false, true]);
eq("TD-04 記録日 3:30", C.recordDay(new Date(2026, 10, 16, 3, 30)), T15);
eq("TD-05 タスク", [v.task.total, v.task.cmp, v.task.perDay, C.buildModel(clone()).remaining], [9, "先週の同じ曜日まで 12件", [1, 2, 3, 0, 1, 2, 0], 25]);
let v12 = view(clone(), T12);
eq("TD-06 タスク（木）", [v12.task.total, v12.task.cmp, v12.task.perDay], [6, "先週の同じ曜日まで 8件", [1, 2, 3, 0, null, null, null]]);
eq("TD-07 習慣", [v.habit.days, v.habit.rate, v.habit.cmp, v.habit.rows.map((r) => r.name + ":" + r.cells.join(""))],
  [6, 87, "先週の同じ曜日まで 85%", ["サプリ:ooo-ooo", "プロテイン:ooo-xoo", "ボルダ:--x----", "ランニング:-o---o-", "転職準備:o-o----", "お酒禁止:ooo-oxo"]]);
let r = clone(); const hi = r.daily[0].indexOf("懸垂"); const row1110 = r.daily.findIndex((x) => x[0] === S(2026, 11, 10)); while (r.daily[row1110].length <= hi) r.daily[row1110].push(""); r.daily[row1110][hi] = "✔";
eq("TD-08 記録した習慣だけ", [view(r, T15).habit.rows.length, view(r, T15, S(2026, 10, 26)).habit.empty], [7, true]);
eq("TD-09 習慣（木）", [v12.habit.days, v12.habit.rate, v12.habit.cmp, v12.habit.rows.find((x) => x.name === "サプリ").cells.join("")], [3, 92, "先週の同じ曜日まで 88%", "ooo-fff"]);
let w = goal(v, "体重");
eq("TD-10 体重", [w.valueText, w.main, w.diff, w.pace, w.points.length], ["77.5kg", "目標 76kg まで あと 1.5kg", "先週の最後の記録より 0.7kg 減", "残り 6.6週、1週間あたり 0.2kg", 5]);
let run = goal(v, "ランニング"), run8 = goal(view(clone(), T15, S(2026, 11, 2)), "ランニング");
eq("TD-11 ランニング", [run.valueText, run.main, run.pace, run8.valueText, run8.main, run8.pace],
  ["21.2km", "／ 目標 50km　あと 28.8km", "残り 6.6週、1週間あたり 4.4km", "10.2km", "／ 目標 50km　あと 39.8km", "残り 7.6週、1週間あたり 5.3km"]);
r = clone(); r.goals.push(["ボルダ", "回数", "ボルダ", 8, S(2026, 11, 1), S(2026, 11, 30), ""]);
let vb = view(r, T15); let b = goal(vb, "ボルダ");
eq("TD-12 回数の目標を足す", [vb.goals.map((g) => g.name), b.valueText, b.main, b.pace], [["体重", "ランニング", "ボルダ"], "3回", "／ 目標 8回　あと 5回", "残り 2.1週、1週間あたり 2.3回"]);
r = clone(); r.goals[1][3] = 78; r.goals[2][5] = S(2026, 11, 20);
let v13 = view(r, T15);
eq("TD-13 届いた・残り7日未満", [goal(v13, "体重").done, goal(v13, "体重").pace, goal(v13, "ランニング").pace], ["目標に届きました", undefined, "残り 5日で あと 28.8km"]);
r = clone(); for (let d = 9; d <= 15; d++) { const i = r.daily.findIndex((x) => x[0] === S(2026, 11, d)); if (r.daily[i].length > 2) r.daily[i][2] = ""; }
let w14 = goal(view(r, T15), "体重");
eq("TD-14 その週に記録がない", [w14.empty, w14.lastRecord, w14.main, w14.diff], [true, "最後の記録：11/8（日） 78.2kg", "目標 76kg まで あと 2.2kg", undefined]);
r = clone(); r.daily[r.daily.findIndex((x) => x[0] === S(2026, 11, 13))][2] = "77.6kg";
let v15 = view(r, T15);
eq("TD-15 読めない値", [v15.unreadable.count, v15.unreadable.first, goal(v15, "体重").valueText, goal(v15, "体重").points.length], [1, { sheet: "毎日の記録", row: 14, header: "体重（kg）" }, "77.5kg", 4]);
r = clone(); r.daily[0][3] = "距離（km）";
let v16 = view(r, T15);
eq("TD-16 見る列がない", [goal(v16, "ランニング").error, goal(v16, "体重").valueText], ["見る列「ランニング距離（km）」が毎日の記録にありません", "77.5kg"]);
r = clone(); [S(2026, 10, 31), S(2026, 12, 24), S(2027, 3, 31)].forEach((s, i) => r.goals.push([`予定${i + 1}`, "予定", "", "", "", s, ""]));
let v17 = view(r, T15);
r = clone(); r.goals = r.goals.filter((g) => g[1] !== "予定");
eq("TD-17 予定", [v17.plan.map((p) => p.date + " " + p.name), view(r, T15).plan], [["2026/12/24（木） 予定2", "2027/03/31（水） 予定3", "2027/12/31（金） アプリ Ver3 完成"], null]);
r = clone(); r.daily[r.daily.findIndex((x) => x[0] === S(2026, 11, 15))][3] = 3.0;
eq("TD-19 距離を足して読み直す", goal(view(r, T15), "ランニング").valueText, "24.2km");
r = clone(); r.tasks.push(["テスト", "", "", S(2026, 11, 12)]);
let v25 = view(r, T15);
eq("TD-25 完了日だけで完了", [v25.task.perDay[3], v25.task.total], [1, 10]);
r = clone(); delete r.goals;
eq("TD-26 シートがない", C.buildModel(r).missing, ["目標"]);
// 実装で見つけた境界：値がまだない列でも目標は誤りにしない
r = clone(); r.daily.forEach((x, i) => { if (i > 0 && x.length > 3) x[3] = ""; });
eq("追加 空の列の合計目標", [goal(view(r, T15), "ランニング").error, goal(view(r, T15), "ランニング").valueText], [undefined, "0.0km"]);
// タスクのページ（S-D02、DR-SPEC-002 2.3）
const tl = (raw, today, f) => C.taskList(C.buildModel(raw), today, f);
let a28 = tl(clone(), T15, "all"), t28 = tl(clone(), T15, "today");
eq("TD-28 フィルタ（★今日やる・すべて）", [t28.items.map((x) => x.name), a28.items.length, a28.items.filter((x) => x.star).length], [["寝袋買う", "ランニング用ライト"], 25, 2]);
eq("TD-29 すべての並び（★→空欄→保留、期限の近い順）", a28.items.slice(0, 5).map((x) => x.name).concat(a28.items.slice(-1).map((x) => x.name)),
  ["寝袋買う", "ランニング用ライト", "ICLの電話", "キャンプの予約", "https://www.youtube.com/watch?v=jh436_zO1EI", "OKオンライン来週頭とか、週末とか。土夜とか。牛乳、ヨーグルト、チーズ、粉チーズ、冷凍餃子"]);
eq("TD-30 カードの補足（分類・期限・備考）", [t28.items[0].meta, a28.items[2].meta, a28.items[2].overdue, a28.items.find((x) => x.name === "LOEWE 001EDP").meta, a28.items.find((x) => x.name === "Thinklpad").meta],
  ["おかいもの · 期限 今日 · メモ：ナンガかモンベル。−5℃まで", "期限切れ 11/13（金）", true, "保留", ""]);
let c30 = tl(clone(), T15, "cat:おかいもの");
eq("TD-31 分類のチップと絞り込み", [a28.cats, c30.items.map((x) => x.name)], [["おかいもの"], ["寝袋買う", "双眼鏡買う", "むじるしのリネンのシャツよさそう。"]]);
r = clone(); r.tasks.push(["今日終えたタスク", "", "今日やる", S(2026, 11, 15)], ["", "", "今日やる"], ["期限が文字", "", "", "", "来週"]);
let d32 = tl(r, T15, "today"), m32 = C.buildModel(r);
eq("TD-32 今日完了は灰色で残る・名前なしは出ない・読めない期限", [d32.items.map((x) => x.name + (x.done ? "（完了）" : "")), d32.items[2].meta, m32.remaining, m32.unreadable.map((u) => u.header + u.row)],
  [["寝袋買う", "ランニング用ライト", "今日終えたタスク（完了）"], "完了 11/15（日）", 26, ["期限" + r.tasks.length]]);
eq("TD-33 AIに渡す文章", [C.aiPrompt(t28.items[0], "advice").split("\n")[0], C.aiPrompt(t28.items[0], "split").startsWith("次のタスクを、15分ずつで終わる具体的な手順に分解"), C.aiPrompt(t28.items[0], "split").split("\n").slice(2),
  C.aiPrompt({ name: "a", cat: "", due: null, memo: "あ".repeat(600) }, "advice").split("\n").pop().length],
  ["次のタスクを進めたいです。進め方のアドバイスと、まずやるべき次のアクションを教えてください。", true, ["タスク：寝袋買う", "分類：おかいもの", "期限：2026/11/15（日）", "メモ：ナンガかモンベル。−5℃まで"], 3 + 500 + 1]);
let mc = C.buildModel(clone());
eq("TD-34 書き込む値（列・日付・新しい行）", [C.colLetter(mc.taskCols.done), C.colLetter(mc.taskCols.state), C.colLetter(26), C.sheetDate(S(2026, 12, 5)), C.newTaskRow(mc.taskCols, "新しいタスク", "おかいもの", true), C.newTaskRow(mc.taskCols, "b", "", false)],
  ["D", "C", "AA", "2026/12/05", ["新しいタスク", "おかいもの", "今日やる", "", "", ""], ["b", "", "", "", "", ""]]);
// 習慣のページ（S-D03、DR-SPEC-002 2.4）
const T16 = S(2026, 11, 16);
let hd = C.habitDay(C.buildModel(clone()), T15, T15, []);
eq("TD-37 数値の列（前回・合計と目標）", hd.nums.map((n) => [n.label, n.unit, n.value, n.sub]), [["体重", "kg", 77.5, "前回 77.6kg（11/13）"], ["ランニング距離", "km", null, "合計 21.2km ／ 目標 50km"]]);
eq("TD-38 その日のまとめ", [hd.habits.length, hd.ok, hd.total, hd.ng, hd.unrec, hd.habits.find((x) => x.name === "サプリ").value, hd.row], [16, 3, 16, 0, 13, "ok", 16]);
const sub = (d, n) => d.habits.find((x) => x.name === n).sub;
let hd16 = C.habitDay(C.buildModel(clone()), T16, T16, []);
eq("TD-39 連続日数", [sub(hd, "サプリ"), sub(hd, "お酒禁止"), sub(hd, "ボルダ"), sub(hd16, "サプリ")], ["連続 3日", "連続 1日", "未記録", "連続 3日"]);
let mm = C.buildModel(clone());
eq("TD-40 前の日は7日前まで", [C.habitDay(mm, S(2026, 11, 8), T15, []).canPrev, C.habitDay(mm, S(2026, 11, 9), T15, []).canPrev, hd.canNext], [false, true, false]);
const keep5 = ["サプリ", "プロテイン", "お酒禁止", "ボルダ", "ランニング"];
const off5 = C.habitColumns(mm).habits.map((c) => c.name).filter((n) => !keep5.includes(n));
let hd41 = C.habitDay(mm, T15, T15, off5);
eq("TD-41 続ける習慣を選ぶ", [hd41.habits.map((x) => x.name), hd41.total, hd41.allHabits], [["サプリ", "プロテイン", "ボルダ", "ランニング", "お酒禁止"], 5, 16]);
let cal = C.habitMonth(mm, 2026, 11, T15, [], "all"), cal5 = C.habitMonth(mm, 2026, 11, T15, off5, "all"), calB = C.habitMonth(mm, 2026, 11, T15, [], "ボルダ");
const day = (c, d) => c.cells.find((x) => x && x.d === d);
eq("TD-42 月のカレンダー", [cal.cells.indexOf(day(cal, 1)), day(cal, 2).cls, day(cal, 12).cls, day(cal, 15).today, day(cal, 16).cls, day(cal5, 2).cls, day(calB, 2).cls, day(calB, 11).cls, day(calB, 12).cls, cal.canPrev, cal.canNext],
  [6, "lo", "none", true, "f", "hi", "ok", "ng", "none", false, false]);
r = clone(); r.daily[0].splice(r.daily[0].length - 1, 0, "睡眠（h）", "瞑想");
let hc = C.habitColumns(C.buildModel(r));
eq("TD-43 値のない列", [hc.nums.some((c) => c.name === "睡眠（h）"), hc.habits.some((c) => c.name === "瞑想")], [true, true]);
eq("TD-44 数値の入力", [C.parseNumInput("７９．２"), C.parseNumInput("79.2kg"), C.parseNumInput("-1"), C.parseNumInput("1000"), C.parseNumInput(" ")], [79.2, null, null, null, ""]);
// 習慣のページ A案（2.9）：日付の帯とタイルの切り替え
let st = C.habitStrip(mm, T15, []);
eq("A案 日付の帯（7日前〜今日）", [st.length, st[0].s === S(2026, 11, 8), st.map((x) => x.cls).join(","), st[7].dow + st[7].d], [8, true, "lo,lo,lo,lo,none,lo,lo,lo", "日15"]);
eq("目安は続ける習慣の半分（切り上げ）", [C.habitGoal(16), C.habitGoal(5), C.habitGoal(1), hd.goal, hd41.goal], [8, 3, 1, 8, 3]);
eq("A案 タイルの切り替え", [C.nextHabitValue(""), C.nextHabitValue("✔"), C.nextHabitValue("✕")], ["✔", "✕", ""]);
eq("A案 合計の目標の進み具合", hd.nums.map((n) => n.progress === null ? null : Math.round(n.progress * 1000) / 1000), [null, 0.424]);
// 列の順番を入れ替えても同じ（TV-01）
r = clone(); const swap = (a, b2) => r.daily.forEach((x) => { while (x.length <= Math.max(a, b2)) x.push(""); [x[a], x[b2]] = [x[b2], x[a]]; });
swap(r.daily[0].indexOf("ボルダ"), r.daily[0].indexOf("お酒禁止"));
let vs = view(r, T15);
eq("TV-01 列の入れ替え", [vs.habit.rate, vs.task.total, goal(vs, "体重").valueText], [87, 9, "77.5kg"]);
// 記録日の境界（共通仕様 3.2：4時で日が替わる。月曜4時で週が替わる）
eq("TD-04b 記録日の境界", [C.recordDay(new Date(2026, 10, 16, 3, 59)), C.recordDay(new Date(2026, 10, 16, 4, 0)), C.recordDay(new Date(2026, 10, 15, 23, 59)), C.recordDay(new Date(2026, 11, 1, 0, 30))],
  [T15, S(2026, 11, 16), T15, S(2026, 11, 30)]);
eq("TD-04c 週の境界（月曜3:59は前の週）", [C.weekStart(C.recordDay(new Date(2026, 10, 16, 3, 59))), C.weekStart(C.recordDay(new Date(2026, 10, 16, 4, 0)))], [S(2026, 11, 9), S(2026, 11, 16)]);
// 「スプレッドシートで開く」の行：記録日の列から探す（行の抜け・並びに左右されない）
r = clone(); const iDel = r.daily.findIndex((x) => x[0] === S(2026, 11, 13)); r.daily.splice(iDel, 1);
const mr = C.buildModel(r), m0 = C.buildModel(clone());
eq("TD-35 今日の行を探す", [C.dailyRow(m0, T15), C.dailyRow(m0, S(2026, 11, 13)), C.dailyRow(mr, S(2026, 11, 13)), C.dailyRow(mr, T15), C.dailyRow(m0, S(2020, 1, 1))],
  [m0.rowOf.get(T15), iDel + 1, iDel, m0.rowOf.get(T15) - 1, null]);
// sw.js が保存するファイルがすべてあること（1つでも欠けると保存が丸ごと失敗する）
const fs = require("fs"), sw = fs.readFileSync(__dirname + "/sw.js", "utf8");
const shell = JSON.parse(sw.match(/const SHELL = (\[[^\]]*\])/)[1]).filter((f) => f !== "./");
eq("TP-01 保存一覧のファイルがある", shell.filter((f) => !fs.existsSync(__dirname + "/" + f)), []);
console.log(`\n${pass} 件合格 / ${fail} 件不合格`);
process.exit(fail ? 1 : 0);
