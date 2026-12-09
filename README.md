# DailyRunner Ver1 振り返り・タスク・習慣

仕様書：DR-SPEC-002 2.8版（Ver1 振り返り・タスク・習慣 機能仕様書）

## ファイル

| ファイル | 内容 |
|---|---|
| index.html | 画面の枠と見た目（CSS） |
| app.js | 画面の表示（振り返り #review・タスク #tasks・習慣 #habits）、読み込み、Google 接続、端末内の保存 |
| core.js | 集計ロジック（画面・通信に依存しない） |
| config.js | Google Cloud の設定値（空のままだと入力例で動く） |
| demo-data.js | 入力例（仕様書 9.1） |
| sw.js / manifest.json / icons | PWA（ホーム画面への追加、通信がないときの起動） |
| icons/src/face.svg・face.png / tools/make_icons.py | アイコンの原本（ハスキーの顔。Claudeのデザイン「ハスキーのアイコン案」の細筆サンプル6）と、そこからアイコン一式を作るスクリプト（`python tools/make_icons.py`） |
| test.js | 集計ロジックの自動テスト（`node test.js`） |

## 手元で試す

```
python3 -m http.server 8765
```

ブラウザで次を開く。

- 入力例：`http://localhost:8765/index.html?demo=1&today=2026-11-15`
- 今日の日付を変えて試す：`today=2026-11-12` など
- タスクのページ：`http://localhost:8765/index.html?demo=1&today=2026-11-15#tasks`
- 習慣のページ：`http://localhost:8765/index.html?demo=1&today=2026-11-15#habits`
- 自動テスト：`node test.js`（40件）

## 使い始めるまでの手順（Windows・おすすめ）

VS Code でこのフォルダを開き、ターミナル（PowerShell）で次を実行する。手順は「Daily Runner 導入手順」のページを参照。

```
winget install --id Git.Git -e
winget install --id GitHub.cli -e
winget install --id Google.CloudSDK -e
# VS Code を開き直してから
gh auth login
gcloud auth login
powershell -ExecutionPolicy Bypass -File .\setup.ps1
```

setup.ps1 は、リポジトリと GitHub Pages、Google Cloud のプロジェクト・API・API キー、config.js の公開までを行う。
OAuth 同意画面とクライアント ID だけは、Google の決まりでブラウザで作る（スクリプトが画面を開いて案内する）。
途中で止まっても、もう一度実行すれば続きから進む。

## 使い始めるまでの手順（手作業で行う場合）

### 1. 公開する場所を用意する（HTTPS が必要）

GitHub Pages などに、このフォルダの中身をそのまま置く。
以下では URL を `https://<ユーザー名>.github.io/daily-runner/` とする。

### 2. Google Cloud の設定

1. Google Cloud コンソールで、新しいプロジェクトを作る。
2. 「API とサービス」→「ライブラリ」で、次の3つを有効にする。
   - Google Sheets API
   - Google Drive API
   - Google Picker API
3. 「OAuth 同意画面」を作る。
   - ユーザーの種類：外部
   - 公開ステータス：テスト
   - テストユーザー：自分の Google アカウント
4. 「認証情報」→「OAuth クライアント ID」を作る。
   - 種類：ウェブ アプリケーション
   - 承認済みの JavaScript 生成元：`https://<ユーザー名>.github.io`
5. 「認証情報」→「API キー」を作り、次のように制限する。
   - アプリケーションの制限：HTTP リファラー（`https://<ユーザー名>.github.io/*`）
   - API の制限：Google Picker API
6. プロジェクト番号を控える（「プロジェクトの設定」に表示される数字）。

### 3. config.js に入れる

```js
window.DR_CONFIG = {
  CLIENT_ID: "1234-xxxx.apps.googleusercontent.com",
  API_KEY: "AIza...",
  APP_ID: "123456789012",
};
```

### 4. スマートフォンで使う

1. Android の Chrome で URL を開く。
2. 「ログインして選ぶ」を押し、「Daily Runner データ」を選ぶ。
3. Chrome のメニューから「ホーム画面に追加」を選ぶ。

## 決まりごと（抜粋）

- **キャッシュの版数：** sw.js の VERSION は `dr-v1-〈仕様書の版〉.〈その版での連番〉`（例：2.5版の2回目の変更は dr-v1-2.5.1）。画面やファイルを変えたら必ず上げる。
- **アプリ名：** 表記は「DailyRunner」に統一する（スプレッドシート名「Daily Runner データ」は除く）。

- **書き込み：** タスクのページの3つの操作だけ書き込む（○＝完了日 D列、★＝状態 C列「今日やる」、＋＝タスクの行を追加）。書く前にその行のタスク名を読み直し、変わっていたら書かない。振り返り・目標・毎日の記録には書き込まない。権限は drive.file（選んだファイルだけ）。
- **読み込み：** 起動時、前面に戻ったとき、「最新にする」を押したときに、batchGet で1回読む。
- **端末内の保存：** 前回の内容は IndexedDB に保存し、起動時にすぐ表示する。
- **ログインの期限切れ：** ログインは約1時間で切れる。切れたら「接続する」を1回押す。
