#!/usr/bin/env python3
"""Reconstruit la page HTML autonome (CSS et JavaScript inclus)."""
from pathlib import Path
base=Path(__file__).parent / "site"
h=(base / "index.template").read_text(encoding="utf-8")
css=(base / "styles.css").read_text(encoding="utf-8")
js=(base / "app.js").read_text(encoding="utf-8")
if "</style" in css.lower() or "</script" in js.lower():
    raise SystemExit("Veuillez échapper les balises de fermeture avant la reconstruction.")
h=h.replace('<link rel="stylesheet" href="./styles.css">', f'<style id="pdf-studio-inlined-styles">\n{css}\n</style>')
h=h.replace('<script src="./app.js" defer></script>', f'<script id="pdf-studio-inlined-app" defer>\n{js}\n</script>')
h=h.replace('<body>', '<body>\n  <noscript><div style="font:16px sans-serif;background:#482d31;color:#fff;padding:22px">JavaScript est désactivé : activez-le dans votre navigateur pour utiliser PDF Studio.</div></noscript>')
(base / "index.html").write_text(h, encoding="utf-8")
print("Page HTML autonome reconstruite :", base / "index.html")
