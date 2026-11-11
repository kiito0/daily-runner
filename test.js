// 受入テストのうち、集計に関わるものを入力例で自動確認する（DR-SPEC-002 2.0 9.2）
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
eq("TD-05 タスク", [v.task.total, v.task.cmp, v.task.perDay, v.task.remaining], [9, "先週の同じ曜日まで 12件", [1, 2, 3, 0, 1, 2, 0], { n: 21, today: 2 }]);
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
r = clone(); r.tasks.push(["テスト", "", "未完了", S(2026, 11, 12)]);
let v25 = view(r, T15);
eq("TD-25 完了日だけで完了", [v25.task.perDay[3], v25.task.total], [1, 10]);
r = clone(); delete r.goals;
eq("TD-26 シートがない", C.buildModel(r).missing, ["目標"]);
// 実装で見つけた境界：値がまだない列でも目標は誤りにしない
r = clone(); r.daily.forEach((x, i) => { if (i > 0 && x.length > 3) x[3] = ""; });
eq("追加 空の列の合計目標", [goal(view(r, T15), "ランニング").error, goal(view(r, T15), "ランニング").valueText], [undefined, "0.0km"]);
// 列の順番を入れ替えても同じ（TV-01）
r = clone(); const swap = (a, b2) => r.daily.forEach((x) => { while (x.length <= Math.max(a, b2)) x.push(""); [x[a], x[b2]] = [x[b2], x[a]]; });
swap(r.daily[0].indexOf("ボルダ"), r.daily[0].indexOf("お酒禁止"));
let vs = view(r, T15);
eq("TV-01 列の入れ替え", [vs.habit.rate, vs.task.total, goal(vs, "体重").valueText], [87, 9, "77.5kg"]);
console.log(`\n${pass} 件合格 / ${fail} 件不合格`);
process.exit(fail ? 1 : 0);
