#!/usr/bin/env python3
"""Build, validate, and generate update.json for Zotero Interactive HTML Viewer."""
import hashlib
import json
import re
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DIST = ROOT / "dist"
XPI_NAME = "zotero-interactive-html-viewer.xpi"
DIST_XPI = DIST / XPI_NAME
ROOT_XPI = ROOT / XPI_NAME
DIST_UPDATE = DIST / "update.json"

INCLUDE_FILES = [
    "manifest.json",
    "bootstrap.js",
    "content/icons/icon.svg",
    "content/icons/store-icon.svg",
    "content/icons/icon-48.png",
    "content/icons/icon-96.png",
    "content/preferences.xhtml",
    "content/scripts/viewer.js",
    "locale/en-US/interactive-html-viewer.ftl",
    "locale/zh-CN/interactive-html-viewer.ftl",
]


def main() -> int:
    # 1. Validate manifest.json against Zotero 8/9/10/11 Extension.sys.mjs mandatory rules
    manifest_path = ROOT / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    if manifest.get("manifest_version") != 2:
        raise ValueError("Zotero extensions require manifest_version == 2")

    zotero_meta = manifest.get("applications", {}).get("zotero", {})
    for req_key in ("id", "update_url", "strict_min_version", "strict_max_version"):
        if not zotero_meta.get(req_key):
            raise ValueError(f"Missing mandatory applications.zotero.{req_key}")
    if "*" in zotero_meta["strict_min_version"].split("."):
        raise ValueError("strict_min_version cannot contain '*'")
    if not zotero_meta["update_url"].startswith(("https://", "http://")):
        raise ValueError("update_url must be a valid URL")

    for size, icon_rel in (manifest.get("icons") or {}).items():
        if not (ROOT / icon_rel).exists():
            raise FileNotFoundError(f"Manifest icon {size} missing: {icon_rel}")

    version = manifest["version"]
    addon_id = zotero_meta["id"]
    homepage = manifest.get("homepage_url", "").rstrip("/")
    if not homepage.startswith("https://github.com/"):
        raise ValueError("homepage_url must point to the GitHub repository")

    print(f"[Manifest OK] {manifest['name']} v{version} ({addon_id})")
    print(f"[Compat] Zotero {zotero_meta['strict_min_version']} .. {zotero_meta['strict_max_version']}")
    print(f"[Update URL] {zotero_meta['update_url']}")

    # 2. Syntax-check JS files (and inline <script> inside host.html) via node --check
    for rel in INCLUDE_FILES:
        p = ROOT / rel
        if not p.exists():
            raise FileNotFoundError(f"Missing required plugin file: {p}")
        if p.suffix == ".js":
            subprocess.run(["node", "--check", str(p)], check=True)
            print(f"[JS OK] {rel}")
        elif p.suffix == ".html":
            txt = p.read_text(encoding="utf-8")
            scripts = re.findall(r"<script>(.*?)</script>", txt, re.S)
            if scripts:
                tmp = ROOT / ".host_check.tmp.js"
                try:
                    tmp.write_text("\n".join(scripts), encoding="utf-8")
                    subprocess.run(["node", "--check", str(tmp)], check=True)
                    print(f"[HTML JS OK] {rel}")
                finally:
                    tmp.unlink(missing_ok=True)

    # 3. Package deterministic .xpi archive
    DIST.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(DIST_XPI, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for rel in INCLUDE_FILES:
            zf.write(ROOT / rel, arcname=rel)

    # Verify archive integrity
    with zipfile.ZipFile(DIST_XPI, "r") as zf:
        bad = zf.testzip()
        if bad is not None:
            raise RuntimeError(f"Corrupt zip entry: {bad}")
        names = zf.namelist()

    shutil.copy2(DIST_XPI, ROOT_XPI)

    # 4. Compute SHA-256 and emit Zotero-compatible update.json
    sha256 = hashlib.sha256(DIST_XPI.read_bytes()).hexdigest()
    update_doc = {
        "addons": {
            addon_id: {
                "updates": [
                    {
                        "version": version,
                        "update_link": f"{homepage}/releases/download/v{version}/{XPI_NAME}",
                        "update_hash": f"sha256:{sha256}",
                        "applications": {
                            "zotero": {
                                "strict_min_version": zotero_meta["strict_min_version"],
                                "strict_max_version": zotero_meta["strict_max_version"],
                            }
                        },
                    }
                ]
            }
        }
    }
    DIST_UPDATE.write_text(
        json.dumps(update_doc, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )

    print(f"[Built XPI] {DIST_XPI} ({DIST_XPI.stat().st_size:,} bytes, {len(names)} files)")
    print(f"[SHA-256]   {sha256}")
    print(f"[Update]    {DIST_UPDATE}")
    for n in names:
        print(f"  - {n}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
