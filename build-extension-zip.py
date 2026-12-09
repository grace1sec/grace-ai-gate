#!/usr/bin/env python3
"""Package the GRACE Chrome extension.

    python3 build-extension-zip.py

Writes public/downloads/youtube-ai-gate-extension.zip with manifest.json at the
zip root, so unzipping gives one folder that Chrome can load directly.
"""
import pathlib
import zipfile

ROOT = pathlib.Path(__file__).resolve().parent
EXT = ROOT / "extension"
OUT = ROOT / "public" / "downloads" / "youtube-ai-gate-extension.zip"

TARGETS = [
    "manifest.json",
    "background.js",
    "content.js",
    "guard.js",
    "styles.css",
    "popup.html",
    "popup.js",
    "popup.css",
    "icons/icon16.png",
    "icons/icon48.png",
    "icons/icon128.png",
    "설치방법.txt",
]


def main() -> None:
    missing = [t for t in TARGETS if not (EXT / t).exists()]
    if missing:
        raise SystemExit("missing files: " + ", ".join(missing))
    OUT.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED) as z:
        for name in TARGETS:
            z.write(EXT / name, name)
    print(f"wrote {OUT.relative_to(ROOT)} ({OUT.stat().st_size / 1024:.0f} KB, {len(TARGETS)} files)")


if __name__ == "__main__":
    main()
