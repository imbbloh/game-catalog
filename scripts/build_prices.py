"""Fetch the published Price List CSV and write a static, crawlable prices page."""
import csv, html, io, os, urllib.request
from datetime import datetime, timezone, timedelta

url = os.environ["PRICE_CSV_URL"]
raw = urllib.request.urlopen(url, timeout=60).read().decode("utf-8")
rows = list(csv.reader(io.StringIO(raw)))
head, body = rows[0], [r for r in rows[1:] if r and r[0].strip()]
if len(body) < 50:  # safety: don't publish an empty or broken list
    raise SystemExit(f"Only {len(body)} rows fetched - refusing to overwrite prices")

if os.path.exists("prices.csv") and open("prices.csv", "rb").read() == raw.encode("utf-8"):
    raise SystemExit(0)  # prices unchanged - nothing to commit

with open("prices.csv", "w", encoding="utf-8", newline="") as f:
    f.write(raw)

sgt = datetime.now(timezone(timedelta(hours=8))).strftime("%d %b %Y, %H:%M SGT")
e = html.escape
trs = []
for r in body:
    r = (r + [""] * 8)[:8]
    title, typ, plat, normal, premium, car, store, cover = r
    if "assets.nintendo.com/image/upload/" in cover:  # ask Nintendo's CDN for a small thumbnail
        cover = cover.replace("w_1200", "w_160").replace("dpr_2.0", "dpr_1.0")
    img = f'<img src="{e(cover)}" alt="" width="56" loading="lazy">' if cover else ""
    store_name = "PS Store" if "playstation" in store else "eShop"
    links = " · ".join(x for x in [
        f'<a href="{e(car)}">Carousell</a>' if car else "",
        f'<a href="{e(store)}">{store_name}</a>' if store else ""] if x)
    trs.append(f"<tr><td>{img}</td><td>{e(title)}</td><td>{e(typ)}</td><td>{e(plat)}</td>"
               f"<td>{e(normal)}</td><td>{e(premium)}</td><td>{links}</td></tr>")
cols = ["", "Game Title", "Product Type", "Platform", "Normal Price (SGD)", "Premium Price (SGD)", "Links"]

page = f"""<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>im.bbloh price list</title>
<style>body{{font-family:system-ui,sans-serif;margin:24px}}table{{border-collapse:collapse}}
td,th{{border:1px solid #ccc;padding:4px 8px;text-align:left;vertical-align:middle}}th{{background:#f3f3f3}}</style>
</head><body>
<h1>im.bbloh price list</h1>
<p>Official prices in SGD. Last updated {sgt}. {len(body)} items.</p>
<table><thead><tr>{''.join(f'<th>{c}</th>' for c in cols)}</tr></thead>
<tbody>
{chr(10).join(trs)}
</tbody></table>
</body></html>
"""
with open("prices.html", "w", encoding="utf-8") as f:
    f.write(page)
print(f"Wrote prices.html with {len(body)} items")
