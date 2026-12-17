"""Fetch the published Price List CSV and write a static, crawlable prices page."""
import csv, html, io, os, re, urllib.request
from datetime import datetime, timezone, timedelta

url = os.environ["PRICE_CSV_URL"]
raw = urllib.request.urlopen(url, timeout=60).read().decode("utf-8")
rows = list(csv.reader(io.StringIO(raw)))
head, body = rows[0], [r for r in rows[1:] if r and r[0].strip()]
if len(body) < 50:  # safety: don't publish an empty or broken list
    raise SystemExit(f"Only {len(body)} rows fetched - refusing to overwrite prices")

sgt = datetime.now(timezone(timedelta(hours=8))).strftime("%d %b %Y, %H:%M SGT")
e = html.escape
trs = []
for r in body:
    r = (r + [""] * 8)[:8]
    title, typ, plat, normal, premium, car, store, cover = r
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
# lightweight text-only page for the WhatsApp agent (no images or links)
lines = []
for r in body:
    r = (r + [""] * 8)[:8]
    title, typ, plat, normal, premium = r[:5]
    price = f"Normal {normal} / Premium {premium}" if premium else normal
    lines.append(f"<li>{e(title)} | {e(typ)} | {e(plat)} | {e(price)}</li>")
lite = f"""<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>im.bbloh price list (text)</title></head><body>
<h1>im.bbloh price list</h1>
<p>Official prices in Singapore dollars (SGD). Last updated {sgt}. {len(body)} items.
Format: Game title | Product type | Platform | Price.
"Provided Account" items have a Normal and a Premium price. "Digital Code" items have one price.</p>
<ul>
{chr(10).join(lines)}
</ul>
</body></html>
"""

# compact CSV for the WhatsApp agent: one row per game + platform, all prices on one row
import unicodedata
def norm(t):
    t = unicodedata.normalize("NFKC", t).lower()
    t = t.replace("\u2019", "'").replace("\u2018", "'").replace("\u00ae", "").replace("\u2122", "")
    t = re.sub(r"[\u2013\u2014\u2212-]", " ", t)
    return re.sub(r"\s+", " ", t).strip()
def plain(t):
    # curly quotes/long dashes/accents -> plain characters (what customers type; Excel-safe)
    t = t.replace("\u2019", "'").replace("\u2018", "'").replace("\u201c", '"').replace("\u201d", '"')
    t = re.sub(r"[\u2013\u2014\u2212]", "-", t).replace("\u00ae", "").replace("\u2122", "")
    t = unicodedata.normalize("NFKD", t).encode("ascii", "ignore").decode()
    return re.sub(r"\s+", " ", t).strip()
merged = {}
for r in body:
    t, typ, plat, normal, premium = [c.strip() for c in (r + [""] * 5)[:5]]
    t = plain(t)
    m = merged.setdefault((norm(t), plat), {"title": t, "plat": plat, "normal": "", "premium": "", "code": ""})
    if typ in ("Game", "Provided Account"):
        m.update(title=t, normal=normal, premium=premium)
    else:
        m["code"] = normal
buf = io.StringIO()
w = csv.writer(buf, lineterminator="\n")
w.writerow(["Game", "Platform", "Normal Price", "Premium Price", "Digital Code Price"])
for m in sorted(merged.values(), key=lambda m: (norm(m["title"]), m["plat"])):
    lab = lambda label, v: v.replace("$", "").strip()
    w.writerow([m["title"], m["plat"], lab("Normal", m["normal"]), lab("Premium", m["premium"]), lab("Digital Code", m["code"])])
agent_csv = buf.getvalue()

# only rewrite files if something other than the "Last updated" time changed
strip = lambda t: re.sub(r"Last updated [^.]*\.", "", t)
old = open("prices.html", encoding="utf-8").read() if os.path.exists("prices.html") else ""
old_lite = open("prices-lite.html", encoding="utf-8").read() if os.path.exists("prices-lite.html") else ""
old_agent = open("prices-agent.csv", encoding="utf-8").read() if os.path.exists("prices-agent.csv") else ""
if strip(old) == strip(page) and strip(old_lite) == strip(lite) and old_agent == agent_csv:
    print("No changes - nothing to update")
    raise SystemExit(0)
with open("prices.html", "w", encoding="utf-8") as f:
    f.write(page)
with open("prices-lite.html", "w", encoding="utf-8") as f:
    f.write(lite)
with open("prices-agent.csv", "w", encoding="utf-8", newline="") as f:
    f.write(agent_csv)
with open("prices.csv", "w", encoding="utf-8", newline="") as f:
    f.write(raw)
print(f"Wrote prices.html with {len(body)} items")
