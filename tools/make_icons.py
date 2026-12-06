"""元画像 1 枚から、アプリで使うアイコン一式を作る。

使い方: python tools/make_icons.py [元画像のパス]
  省略時は icons/src/face.png を使う。
  元画像は正方形でなくてもよい（透明の余白を足して正方形にする）。512px 以上を推奨。
  icons/src/face.svg が原本（ベクター）。face.png はそれを 1024px で書き出したもの。

作るもの（icons/ 配下）
  favicon.ico           16/32/48px  … ブラウザのタブ（古いブラウザ向け）
  favicon-32.png        32px        … ブラウザのタブ
  apple-touch-icon.png  180px       … iPhone のホーム画面（透過不可のため背景色で埋める）
  icon-192.png          192px       … Android のホーム画面
  icon-512.png          512px       … Android の起動画面
  icon-maskable-512.png 512px       … Android の丸・角丸の切り抜き用（顔が欠けないよう 80% に縮めて余白を取る）
"""
import sys
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "icons"
BG = (15, 17, 21, 255)  # #0f1115（manifest の background_color と同じ）


def square(img):
    # イラストの端（耳など）が欠けないよう、切り抜かずに透明の余白を足して正方形にする
    w, h = img.size
    s = max(w, h)
    base = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    base.alpha_composite(img, ((s - w) // 2, (s - h) // 2))
    return base


def fit(img, size):
    return img.resize((size, size), Image.LANCZOS)


def on_bg(img, size, scale=1.0):
    base = Image.new("RGBA", (size, size), BG)
    inner = fit(img, round(size * scale))
    off = (size - inner.width) // 2
    base.alpha_composite(inner, (off, off))
    return base


def main():
    src = Path(sys.argv[1]) if len(sys.argv) > 1 else OUT / "src" / "face.png"
    img = square(Image.open(src).convert("RGBA"))
    if img.width < 512:
        print(f"注意: 元画像が {img.width}px です。512px 以上だと Android の起動画面がきれいに出ます")
    fit(img, 32).save(OUT / "favicon-32.png")
    fit(img, 48).save(OUT / "favicon.ico", sizes=[(16, 16), (32, 32), (48, 48)])
    on_bg(img, 180).convert("RGB").save(OUT / "apple-touch-icon.png")
    fit(img, 192).save(OUT / "icon-192.png")
    fit(img, 512).save(OUT / "icon-512.png")
    on_bg(img, 512, 0.8).save(OUT / "icon-maskable-512.png")
    print("作成しました:", ", ".join(p.name for p in sorted(OUT.glob("*.*"))))


if __name__ == "__main__":
    main()
