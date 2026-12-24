# Gives every script in index.html a version taken from its content.
# Cloudflare tells browsers to keep .js files for 4 hours. index.html itself is always fetched
# fresh, so a new version in it makes the browser load the new file at once.
# Run before every commit: python3 tools/stamp.py   (from the repo root)

import hashlib
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def version(path):
    # line endings are normalized, so the version is the same on every computer
    return hashlib.sha256(path.read_bytes().replace(b"\r\n", b"\n")).hexdigest()[:10]


def block():
    files = sorted(p.name for p in ROOT.glob("*.js"))
    imports = {f"./{f}": f"./{f}?v={version(ROOT / f)}" for f in files}
    return ("<!-- versions:start (tools/stamp.py) -->\n"
            f'<script type="importmap">{json.dumps({"imports": imports})}</script>\n'
            f'<script type="module" src="{imports["./app.js"]}"></script>\n'
            "<!-- versions:end -->")


def main():
    index = ROOT / "index.html"
    html = index.read_text(encoding="utf-8")
    plain = '<script type="module" src="./app.js"></script>'
    if "<!-- versions:start" in html:
        html = re.sub(r"<!-- versions:start.*?versions:end -->", lambda m: block(), html, flags=re.S)
    else:
        assert html.count(plain) == 1
        html = html.replace(plain, block())
    index.write_text(html, encoding="utf-8")
    print("stamped")


if __name__ == "__main__":
    main()
