// Builds games.json — a static snapshot of the Google Sheet catalog.
// Run by .github/workflows/catalog.yml every 15 minutes so the website can
// load the whole catalog in one same-origin request instead of three slow
// Google gviz requests.
const fs = require('fs');

const SHEET_ID = '1ly37Y9r-_q44Fp7DpfMVlo_8JdYPHCHwapA6kHy-msw';

const SHEET_TABS = [
  { tab: 'Nintendo Switch Games',       type: 'ns' },
  { tab: 'Playstation Games',           type: 'ps' },
  { tab: 'Digital Codes - Switch',      type: 'code' },
  // Optional: skipped without error until the tab exists in the sheet.
  { tab: 'Digital Codes - Playstation', type: 'code', optional: true },
];

// Same column rules as index.html: E = store URL, F = eShop title, I = cover.
const URL_COL   = 4;
const ESHOP_COL = 5;
const COVER_COL = 8;

const IMG_URL_RE  = /^https?:\/\/\S+\.(png|jpe?g|webp|gif)(\?\S*)?$/i;
const IMG_HOST_RE = /^https?:\/\/(image\.api\.playstation\.com|assets\.nintendo\.com|img-eshop\.cdn\.nintendo\.net|lh\d\.googleusercontent\.com|drive\.google\.com)\//i;

async function fetchTab(tabName, type) {
  const url = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:json&sheet=${encodeURIComponent(tabName)}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${tabName}`);
  const text = await res.text();
  const json = JSON.parse(text.match(/setResponse\(([\s\S]*)\)\s*;?\s*$/)[1]);
  if (json.status === 'error') throw new Error(`Sheet error: ${tabName}`);
  const table = json.table;

  let rows    = table.rows;
  let headers = table.cols.map(c => (c.label || '').toLowerCase().trim());
  if (headers.join('') === '' && rows.length) {
    headers = (rows[0].c || []).map(c => c && c.v != null ? String(c.v).toLowerCase().trim() : '');
    rows = rows.slice(1);
  }

  const colIdx = keywords => headers.findIndex(h => keywords.some(k => h.includes(k)));
  const idx = {
    title:     colIdx(['game title', 'title', 'game name', 'game', 'name']),
    normal:    colIdx(['normal']),
    premium:   colIdx(['premium']),
    price:     colIdx(['price', 'cost', 'amount']),
    platform:  colIdx(['platform']),
    url:       URL_COL,
    eshop:     ESHOP_COL,
    cover:     colIdx(['cover url', 'cover image', 'cover', 'image url', 'image', 'thumbnail']),
    carousell: colIdx(['carousell url']),
  };
  if (idx.cover < 0) idx.cover = COVER_COL;
  console.log(`[${tabName}] headers:`, JSON.stringify(headers));
  console.log(`[${tabName}] carousell col idx:`, idx.carousell, '→ header:', headers[idx.carousell]);

  const val = (row, i) => {
    if (i < 0 || !row.c || !row.c[i]) return '';
    const v = row.c[i].v;
    return v !== null && v !== undefined ? String(v) : '';
  };
  const toPrice = v => {
    const n = parseFloat(String(v).replace(/[^0-9.]/g, ''));
    return isNaN(n) ? null : n;
  };
  const rowCover = row => {
    const v = val(row, idx.cover).trim();
    if (/^https?:\/\//i.test(v)) return v;
    const cells = row.c || [];
    for (let i = 0; i < cells.length; i++) {
      if (i === idx.url || i === idx.title) continue;
      const s = cells[i] && cells[i].v != null ? String(cells[i].v).trim() : '';
      if (IMG_URL_RE.test(s) || IMG_HOST_RE.test(s)) return s;
    }
    return '';
  };

  return rows
    .filter(row => row.c && idx.title >= 0 && row.c[idx.title] && row.c[idx.title].v)
    .map(row => ({
      title:        val(row, idx.title).trim(),
      normalPrice:  toPrice(val(row, idx.normal)),
      premiumPrice: toPrice(val(row, idx.premium)),
      codePrice:    toPrice(val(row, idx.price)),
      platform:     val(row, idx.platform).trim(),
      // idx.url is a pinned column, and in the code tabs it holds the
      // Carousell listing rather than a storefront. Keep only real store
      // pages; the Raw Data - Digital Codes pass fills the rest in below.
      storeUrl:     (u => isStoreUrl(u) ? u : '')(val(row, idx.url).trim()),
      eshopTitle:   val(row, idx.eshop).trim(),
      coverUrl:     rowCover(row),
      carousellUrl: val(row, idx.carousell).trim(),
      type,
    }))
    .filter(g => g.title.length > 0);
}

// "Raw Data" tab: primary source of cover art. Headers are
// Timestamp, Game Title, ..., Cover URL — so title is column B (index 1)
// and cover is column I (index 8). Matched to games by normalized title.
const RAW_TAB = 'Raw Data';
const RAW_TITLE_COL = 1;
const RAW_COVER_COL = 8;

const normTitle = t => String(t).toLowerCase().replace(/[™®©]/g, '').replace(/\s+/g, ' ').trim();

async function fetchRawCovers() {
  const url = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:json&sheet=${encodeURIComponent(RAW_TAB)}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${RAW_TAB}`);
  const text = await res.text();
  const json = JSON.parse(text.match(/setResponse\(([\s\S]*)\)\s*;?\s*$/)[1]);
  if (json.status === 'error') throw new Error(`Sheet error: ${RAW_TAB}`);

  const labels = json.table.cols.map(c => (c.label || '').toLowerCase().trim());
  console.log(`${RAW_TAB} headers:`, JSON.stringify(labels));

  // Prefer header detection; fall back to the known fixed positions
  let iTitle = labels.findIndex(h => h.includes('game title') || h === 'title');
  let iCover = labels.findIndex(h => h.includes('cover'));
  if (iTitle < 0) iTitle = RAW_TITLE_COL;
  if (iCover < 0) iCover = RAW_COVER_COL;

  const covers = {};
  json.table.rows.forEach(row => {
    const c = row.c || [];
    const key   = c[iTitle] && c[iTitle].v != null ? String(c[iTitle].v) : '';
    const cover = c[iCover] && c[iCover].v != null ? String(c[iCover].v).trim() : '';
    if (key && /^https?:\/\//i.test(cover)) covers[normTitle(key)] = cover;
  });
  console.log(`${RAW_TAB}: ${Object.keys(covers).length} cover URLs`);
  return covers;
}

// Picking the store column by header alone has gone wrong twice: a loose "url"
// match took "Cover URL", and excluding that let it fall through to "Carousell
// URL". So the value decides — a store link is a page on a first party
// storefront, and anything else is not one whatever column it sat in.
const STORE_COL_RE = /eshop url|store url|game url|official/;
const NON_STORE_COL_RE = /cover|image|thumb|photo|art|carousell|listing/;
const STORE_HOST_RE = /^https?:\/\/([a-z0-9-]+\.)*(nintendo\.com|nintendo\.co\.[a-z]{2}|playstation\.com)\//i;
const isStoreUrl = u =>
  /^https?:\/\//i.test(u) &&
  !/\.(png|jpe?g|webp|gif|avif)(\?|#|$)/i.test(u) &&
  STORE_HOST_RE.test(u);

// "Raw Data - Digital Codes" tab: store links for code-type games.
// Column C (index 2) = game title, column F (index 5) = eShop URL.
const RAW_CODES_TAB = 'Raw Data - Digital Codes';
const RAW_CODES_TITLE_COL = 2;
const RAW_CODES_URL_COL   = 5;

async function fetchRawCodeUrls() {
  const url = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:json&sheet=${encodeURIComponent(RAW_CODES_TAB)}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${RAW_CODES_TAB}`);
  const text = await res.text();
  const json = JSON.parse(text.match(/setResponse\(([\s\S]*)\)\s*;?\s*$/)[1]);
  if (json.status === 'error') throw new Error(`Sheet error: ${RAW_CODES_TAB}`);

  const labels = json.table.cols.map(c => (c.label || '').toLowerCase().trim());
  console.log(`${RAW_CODES_TAB} headers:`, JSON.stringify(labels));

  let iTitle = labels.findIndex(h => h.includes('game title') || h === 'title');
  // A bare "url" match would take "Cover URL" when that column comes first,
  // putting the artwork behind the store link. Name the store columns, and
  // never accept a picture column however it is spelled.
  let iUrl = labels.findIndex(h => !NON_STORE_COL_RE.test(h) && STORE_COL_RE.test(h));
  if (iUrl < 0) iUrl = labels.findIndex(h => !NON_STORE_COL_RE.test(h) && h.includes('url'));
  if (iTitle < 0) iTitle = RAW_CODES_TITLE_COL;
  if (iUrl < 0)   iUrl   = RAW_CODES_URL_COL;
  console.log(`${RAW_CODES_TAB}: title col ${iTitle}, store col ${iUrl} (${labels[iUrl] || '?'})`);

  const cell = (row, i) => {
    const c = row.c || [];
    return c[i] && c[i].v != null ? String(c[i].v).trim() : '';
  };

  // Whatever the header said, keep only storefront pages. If the chosen column
  // yields none, scan the row — that recovers from a renamed or reordered
  // column without guessing.
  const urls = {};
  let rescued = 0, rejected = 0;
  json.table.rows.forEach(row => {
    const key = cell(row, iTitle);
    if (!key) return;
    let u = cell(row, iUrl);
    if (!isStoreUrl(u)) {
      if (u) rejected++;
      u = '';
      for (let i = 0; i < labels.length; i++) {
        if (NON_STORE_COL_RE.test(labels[i])) continue;
        const v = cell(row, i);
        if (isStoreUrl(v)) { u = v; rescued++; break; }
      }
    }
    if (u) urls[normTitle(key)] = u;
  });
  if (rejected) console.warn(`${RAW_CODES_TAB}: ${rejected} values in the store column were not storefront links`);
  if (rescued)  console.warn(`${RAW_CODES_TAB}: recovered ${rescued} store links from another column`);
  console.log(`${RAW_CODES_TAB}: ${Object.keys(urls).length} store URLs`);
  return urls;
}

(async () => {
  const [results, rawResult, rawCodeUrls] = await Promise.all([
    Promise.allSettled(SHEET_TABS.map(s => fetchTab(s.tab, s.type))),
    fetchRawCovers().catch(err => { console.warn('Raw Data error:', err.message); return {}; }),
    fetchRawCodeUrls().catch(err => { console.warn('Raw Data - Digital Codes error:', err.message); return {}; }),
  ]);
  const games = results.flatMap(r => r.status === 'fulfilled' ? r.value : []);
  // A required tab that fails would silently drop a whole platform from the
  // snapshot, which is worse than not rebuilding it — so abort and leave the
  // previous games.json in place. Optional tabs may simply not exist yet.
  const errs = results
    .map((r, i) => (r.status === 'rejected' && !SHEET_TABS[i].optional)
      ? `${SHEET_TABS[i].tab}: ${r.reason.message}` : null)
    .filter(Boolean);
  results.forEach((r, i) => {
    if (r.status === 'rejected' && SHEET_TABS[i].optional)
      console.log(`Optional tab skipped — ${SHEET_TABS[i].tab}: ${r.reason.message}`);
  });
  if (errs.length) {
    console.error('Required tab(s) failed, refusing to write a partial games.json:\n  ' + errs.join('\n  '));
    process.exit(1);
  }

  // Raw Data covers take priority; per-tab column I stays as fallback
  let rawHits = 0;
  games.forEach(g => {
    const c = rawResult[normTitle(g.title)] || rawResult[normTitle(g.eshopTitle)];
    if (c) { g.coverUrl = c; rawHits++; }
  });
  console.log(`Covers from ${RAW_TAB}: ${rawHits}/${games.length} games`);

  // Digital Codes store links come from Raw Data - Digital Codes
  let codeHits = 0;
  games.forEach(g => {
    if (g.type !== 'code') return;
    const u = rawCodeUrls[normTitle(g.title)] || rawCodeUrls[normTitle(g.eshopTitle)];
    if (u) { g.storeUrl = u; codeHits++; }
  });
  console.log(`Store URLs from ${RAW_CODES_TAB}: ${codeHits}/${games.filter(g => g.type === 'code').length} code games`);

  // Nothing that is not a storefront page should reach games.json under
  // storeUrl, whichever column it came from.
  const notStore = games.filter(g => g.storeUrl && !isStoreUrl(g.storeUrl));
  if (notStore.length) {
    console.warn(`Dropping ${notStore.length} storeUrl values that are not storefront pages, e.g. ${notStore[0].title}: ${notStore[0].storeUrl}`);
    notStore.forEach(g => { g.storeUrl = ''; });
  }
  if (!games.length) {
    console.error('No games parsed — refusing to write an empty games.json');
    process.exit(1);
  }
  let prev = null;
  try { prev = JSON.parse(fs.readFileSync('games.json', 'utf8')); } catch (e) {}
  if (prev && JSON.stringify(prev.games) === JSON.stringify(games)) {
    console.log(`games.json unchanged (${games.length} games) — skipping write`);
    return;
  }
  fs.writeFileSync('games.json', JSON.stringify({ ts: Date.now(), games }));
  console.log(`Wrote games.json with ${games.length} games (${errs.length} tab errors)`);
})().catch(err => { console.error(err); process.exit(1); });
