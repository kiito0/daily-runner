<#
  Daily Runner Ver1 セットアップ（Windows PowerShell 5.1 / PowerShell 7）
  使い方：このフォルダ（index.html がある場所）で次を実行する
    powershell -ExecutionPolicy Bypass -File .\setup.ps1
  途中で止まっても、もう一度実行すれば続きから進む（.setup-state.json に進み具合を残す）。
#>
param(
  [string]$RepoName = "daily-runner"
)

# 外部コマンドが標準エラーに書いても止まらないようにする（Windows PowerShell 5.1 対策）。失敗は終了コードで判断する
$ErrorActionPreference = "Continue"
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}
$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $Here
$StateFile = Join-Path $Here ".setup-state.json"

function Say($msg)  { Write-Host $msg }
function Step($msg) { Write-Host ""; Write-Host "==== $msg ====" -ForegroundColor Cyan }
function Ok($msg)   { Write-Host "  OK  $msg" -ForegroundColor Green }
function Warn($msg) { Write-Host "  注意 $msg" -ForegroundColor Yellow }
function Fail($msg) { Write-Host ""; Write-Host "  止めました：$msg" -ForegroundColor Red; Write-Host "  直してから、もう一度 setup.ps1 を実行してください（続きから進みます）。"; exit 1 }

# 外部コマンドを実行し、失敗したら止める。出力（文字列）を返す
function Run {
  param([string]$Exe, [string[]]$CmdArgs, [string]$Why, [switch]$Quiet)
  $out = & $Exe @CmdArgs 2>&1
  $code = $LASTEXITCODE
  $text = ($out | ForEach-Object { "$_" }) -join "`n"
  if ($code -ne 0) {
    if (-not $Quiet) { Write-Host $text -ForegroundColor DarkGray }
    Fail $Why
  }
  return $text.Trim()
}
# 失敗してもよいコマンド（有無の確認用）。成功なら $true
function Try-Run {
  param([string]$Exe, [string[]]$CmdArgs)
  $null = & $Exe @CmdArgs 2>&1
  return ($LASTEXITCODE -eq 0)
}

function Load-State {
  if (Test-Path $StateFile) { return (Get-Content $StateFile -Raw -Encoding UTF8 | ConvertFrom-Json) }
  return [pscustomobject]@{ projectId = ""; apiKey = ""; projectNumber = ""; clientId = "" }
}
function Save-State($s) {
  $json = $s | ConvertTo-Json
  [IO.File]::WriteAllText($StateFile, $json, (New-Object Text.UTF8Encoding($false)))
}
$S = Load-State

# ---------------------------------------------------------------- 0
Step "0/7 必要なものの確認"
if (-not (Test-Path (Join-Path $Here "index.html"))) { Fail "このフォルダに index.html がありません。zip を展開したフォルダで実行してください" }
$missing = @()
foreach ($c in @(@{n="git"; id="Git.Git"}, @{n="gh"; id="GitHub.cli"}, @{n="gcloud"; id="Google.CloudSDK"})) {
  if (-not (Get-Command $c.n -ErrorAction SilentlyContinue)) { $missing += $c }
}
if ($missing.Count -gt 0) {
  Say "  次のツールが見つかりません。下のコマンドで入れてから、VS Code を開き直してください。"
  foreach ($m in $missing) { Say ("    winget install --id {0} -e" -f $m.id) }
  Fail "ツールが足りません"
}
Ok "git / gh / gcloud があります"
if (-not (Try-Run "gh" @("auth","status"))) { Fail "GitHub にログインしていません。gh auth login を実行してください" }
$Login = Run "gh" @("api","user","--jq",".login") "GitHub のユーザー名を取得できませんでした"
Ok "GitHub：$Login"
$Account = Run "gcloud" @("auth","list","--filter=status:ACTIVE","--format=value(account)") "gcloud の状態を確認できませんでした"
if (-not $Account) { Fail "Google Cloud にログインしていません。gcloud auth login を実行してください（「Daily Runner データ」があるアカウントで）" }
Ok "Google：$Account"

$Origin = "https://$Login.github.io"
$AppUrl = "$Origin/$RepoName/"

# ---------------------------------------------------------------- 1
Step "1/7 GitHub にリポジトリを作って公開する"
if (-not (Test-Path (Join-Path $Here ".git"))) {
  Run "git" @("init","-b","main") "git init に失敗しました" | Out-Null
}
$email = & git config user.email 2>$null
if (-not $email) {
  Run "git" @("config","user.name",$Login) "git の設定に失敗しました" | Out-Null
  Run "git" @("config","user.email","$Login@users.noreply.github.com") "git の設定に失敗しました" | Out-Null
}
$gi = Join-Path $Here ".gitignore"
if (-not (Test-Path $gi) -or -not ((Get-Content $gi -Raw) -match "setup-state")) { [IO.File]::AppendAllText($gi, ".setup-state.json`n", (New-Object Text.UTF8Encoding($false))) }
Run "git" @("add","-A") "git add に失敗しました" | Out-Null
if (-not (Try-Run "git" @("diff","--cached","--quiet"))) { Run "git" @("commit","-m","Daily Runner Ver1") "git commit に失敗しました" | Out-Null }

if (Try-Run "gh" @("repo","view","$Login/$RepoName")) {
  Ok "リポジトリ $Login/$RepoName はすでにあります"
  if (-not (Try-Run "git" @("remote","get-url","origin"))) { Run "git" @("remote","add","origin","https://github.com/$Login/$RepoName.git") "remote の設定に失敗しました" | Out-Null }
  Run "git" @("push","-u","origin","main") "push に失敗しました" | Out-Null
} else {
  Run "gh" @("repo","create",$RepoName,"--public","--source",".","--remote","origin","--push") "リポジトリを作れませんでした" | Out-Null
  Ok "リポジトリ $Login/$RepoName を作りました（公開）"
}
if (Try-Run "gh" @("api","repos/$Login/$RepoName/pages")) {
  Ok "GitHub Pages はすでに有効です"
} else {
  Run "gh" @("api","-X","POST","repos/$Login/$RepoName/pages","-f","source[branch]=main","-f","source[path]=/") "GitHub Pages を有効にできませんでした" | Out-Null
  Ok "GitHub Pages を有効にしました"
}

# ---------------------------------------------------------------- 2
Step "2/7 Google Cloud のプロジェクト"
if (-not $S.projectId) {
  $S.projectId = "daily-runner-" + (Get-Random -Minimum 10000 -Maximum 99999)
  Save-State $S
}
$P = $S.projectId
if (Try-Run "gcloud" @("projects","describe",$P)) {
  Ok "プロジェクト $P はすでにあります"
} else {
  Run "gcloud" @("projects","create",$P,"--name=daily-runner") "プロジェクトを作れませんでした（初めての場合は https://console.cloud.google.com/ を一度開いて利用規約に同意してください）" | Out-Null
  Ok "プロジェクト $P を作りました"
}
Run "gcloud" @("config","set","project",$P) "プロジェクトを選べませんでした" -Quiet | Out-Null
$S.projectNumber = Run "gcloud" @("projects","describe",$P,"--format=value(projectNumber)") "プロジェクト番号を取得できませんでした"
Save-State $S
Ok "プロジェクト番号：$($S.projectNumber)"
$billing = & gcloud billing projects describe $P --format="value(billingEnabled)" 2>$null
if ($LASTEXITCODE -ne 0) {
  Ok "請求先は確認できませんでした（新しく作ったプロジェクトには、請求先はつながっていません）"
} elseif ("$billing".Trim() -eq "True") {
  Warn "このプロジェクトに請求先アカウントがつながっています。費用を0円に保つため、コンソールの「お支払い」でリンクを外してください"
} else {
  Ok "請求先アカウントはつながっていません（費用は発生しません）"
}

# ---------------------------------------------------------------- 3
Step "3/7 API を有効にする"
Run "gcloud" @("services","enable","sheets.googleapis.com","drive.googleapis.com","picker.googleapis.com","apikeys.googleapis.com","--project",$P) "API を有効にできませんでした" | Out-Null
Ok "Sheets / Drive / Picker / API Keys を有効にしました"

# ---------------------------------------------------------------- 4
Step "4/7 API キー（Picker 用・自分の URL だけで使える）"
if ($S.apiKey) {
  Ok "API キーはすでにあります"
} else {
  Run "gcloud" @("services","api-keys","create","--project",$P,"--display-name=daily-runner-picker","--api-target=service=picker.googleapis.com","--allowed-referrers=$AppUrl*") "API キーを作れませんでした（1分ほど待ってから、もう一度実行してください）" | Out-Null
  $keyName = Run "gcloud" @("services","api-keys","list","--project",$P,"--filter=displayName=daily-runner-picker","--format=value(name)","--limit=1") "API キーを探せませんでした"
  $S.apiKey = Run "gcloud" @("services","api-keys","get-key-string",$keyName,"--format=value(keyString)") "API キーの値を取得できませんでした"
  Save-State $S
  Ok "API キーを作りました（制限：Picker API、$AppUrl*）"
}

# ---------------------------------------------------------------- 5
Step "5/7 ブラウザでの作業（約10分・ここだけ手作業）"
if ($S.clientId) {
  Ok "クライアント ID はすでに入っています：$($S.clientId)"
} else {
  Say ""
  Say "  OAuth 同意画面とクライアント ID は、Google の決まりでコマンドから作れません。"
  Say "  これからブラウザで3つの画面を開きます。導入手順のページの「手順3」に沿って操作してください。"
  Say ""
  Say "  (1) 同意画面を作る        アプリ名：Daily Runner ／ 対象：外部"
  Say "  (2) テストユーザーを追加  $Account"
  Say "  (3) クライアントを作る    種類：ウェブ アプリケーション"
  Say "                            承認済みの JavaScript 生成元：$Origin"
  Say ""
  try { Set-Clipboard -Value $Origin; Say "  （生成元 $Origin をクリップボードにコピーしました）" } catch {}
  Read-Host "  Enter を押すとブラウザが開きます"
  foreach ($u in @("https://console.cloud.google.com/auth/overview?project=$P", "https://console.cloud.google.com/auth/audience?project=$P", "https://console.cloud.google.com/auth/clients/create?project=$P")) {
    try { Start-Process $u } catch { Say "  開けなかったので、ブラウザで開いてください：$u" }
    Start-Sleep -Seconds 1
  }
  while ($true) {
    $cid = (Read-Host "  できたクライアント ID を貼り付けて Enter").Trim()
    if ($cid -match '^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$') { break }
    Warn "形式が違います（例：1234567890-abcdef.apps.googleusercontent.com）。もう一度貼り付けてください"
  }
  $S.clientId = $cid
  Save-State $S
  Ok "クライアント ID を受け取りました"
}

# ---------------------------------------------------------------- 6
Step "6/7 config.js を書いて公開する"
$cfg = @"
/* Google Cloud の設定値（setup.ps1 が書いたもの） */
window.DR_CONFIG = {
  CLIENT_ID: "$($S.clientId)",
  API_KEY: "$($S.apiKey)",
  APP_ID: "$($S.projectNumber)",
};
"@
[IO.File]::WriteAllText((Join-Path $Here "config.js"), $cfg, (New-Object Text.UTF8Encoding($false)))
Run "git" @("add","config.js") "git add に失敗しました" | Out-Null
if (-not (Try-Run "git" @("diff","--cached","--quiet"))) {
  Run "git" @("commit","-m","config.js を設定") "git commit に失敗しました" | Out-Null
  Run "git" @("push","origin","main") "push に失敗しました" | Out-Null
  Ok "config.js を公開しました"
} else {
  Ok "config.js は公開済みです"
}

# ---------------------------------------------------------------- 7
Step "7/7 公開を待つ"
$built = $false
for ($i = 0; $i -lt 30; $i++) {
  $st = & gh api "repos/$Login/$RepoName/pages/builds/latest" --jq ".status" 2>$null
  if ("$st".Trim() -eq "built") { $built = $true; break }
  Start-Sleep -Seconds 10
}
if ($built) { Ok "公開されました" } else { Warn "公開の完了を確認できませんでした。数分たってから URL を開いてください" }

Say ""
Write-Host "  完了しました。スマートフォンの Chrome で次の URL を開き、「ログインして選ぶ」を押してください。" -ForegroundColor Green
Say ""
Say "    $AppUrl"
Say ""
Say "  （入力例で試す：${AppUrl}index.html?demo=1）"
