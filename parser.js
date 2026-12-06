// parser.js — reads the text of an Israeli "banking ID" annual report (תעודת זהות בנקאית)
// and of a housing-loan annual report, and returns a normalized data model.
// Pure functions only: the input is the text items pdf.js returns, so the same code
// runs in the browser and in the Node tests.

// ---------- text helpers ----------

const BIDI_MARKS = /[‎‏‪-‮⁦-⁩]/g;

export function normText(s) {
  return String(s || "")
    .replace(BIDI_MARKS, "")
    .replace(/[״“”„″]/g, '"') // gershayim and curly quotes
    .replace(/[׳‘’′]/g, "'") // geresh and curly apostrophes
    .replace(/''/g, '"') // two apostrophes used as gershayim ("עו''ש")
    .replace(/ /g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const HEB = /[֐-׿]/;

// A PDF that stores Hebrew in visual order gives reversed words ("תולמע" for "עמלות").
// Reverse word order and the letters of Hebrew words, keep numbers as they are.
export function fixVisualOrder(s) {
  const tokens = s.split(/(\s+)/).reverse();
  return tokens
    .map((t) => (HEB.test(t) ? [...t].reverse().join("").replace(/[()]/g, (c) => (c === "(" ? ")" : "(")) : t))
    .join("");
}

const NUM_RE = /^[-(]?\d{1,3}(?:,\d{3})+(?:\.\d+)?[-)]?$|^[-(]?\d+(?:\.\d+)?[-)]?$/;

export function isNumToken(t) {
  return NUM_RE.test(t);
}

export function parseNum(t) {
  if (t == null) return null;
  let s = String(t).trim();
  if (!isNumToken(s)) return null;
  let neg = false;
  if (s.startsWith("(") && s.endsWith(")")) { neg = true; s = s.slice(1, -1); }
  if (s.startsWith("-")) { neg = true; s = s.slice(1); }
  if (s.endsWith("-")) { neg = true; s = s.slice(0, -1); }
  const v = Number(s.replace(/,/g, ""));
  if (!Number.isFinite(v)) return null;
  return neg ? -v : v;
}

function decimals(t) {
  const m = String(t).replace(/[-()]/g, "").match(/\.(\d+)$/);
  return m ? m[1].length : 0;
}

// Numbers that appear inside a string ("סה"כ לתקופה: 1,234.50", "מס' טלפון 058-...").
export function numbersIn(s) {
  const out = [];
  const re = /-?\(?\d{1,3}(?:,\d{3})+(?:\.\d+)?\)?-?|-?\(?\d+(?:\.\d+)?\)?-?/g;
  let m;
  while ((m = re.exec(s))) {
    const raw = m[0];
    // skip parts of dates (12/2025) and ranges (2025--2025)
    const before = s[m.index - 1] || "";
    const after = s[m.index + raw.length] || "";
    if (before === "/" || after === "/") continue;
    const v = parseNum(raw.replace(/-+$/, (x) => (x.length === 1 ? x : "")));
    if (v != null) out.push({ raw, value: v, dec: decimals(raw) });
  }
  return out;
}

// ---------- lines ----------

// items: [{str, x, y, w, h}] for one page, as pdf.js gives them (y grows upward).
// Some PDFs (Discount's, for one) store every letter as its own piece. Pieces that touch are one word:
// Hebrew letters keep the right-to-left order, digits and Latin letters go back to left-to-right.
// Returns words with their position: [{str, x, w, h}].
function joinGlyphs(items) {
  const groups = [];
  let cur = null;
  for (const it of items) {
    if (cur) {
      const gap = cur.left - (it.x + it.w);
      const em = Math.max(it.h || 0, cur.h || 0, 6);
      if (gap < em * 0.12 && gap > -em * 0.6) {
        cur.parts.push(it);
        cur.left = Math.min(cur.left, it.x);
        continue;
      }
    }
    cur = { parts: [it], left: it.x, h: it.h };
    groups.push(cur);
  }
  return groups.map((g) => {
    const p = g.parts;
    let str;
    if (p.length === 1) str = p[0].str;
    else if (p.some((q) => HEB.test(q.str))) str = normText(p.map((q) => q.str).join(""));
    else str = [...p].sort((a, b) => a.x - b.x).map((q) => q.str).join("");
    const left = Math.min(...p.map((q) => q.x));
    const right = Math.max(...p.map((q) => q.x + q.w));
    return { str, x: left, w: right - left, h: g.h };
  });
}

export function buildLines(items, pageIndex = 0) {
  const clean = items
    .map((it) => ({ ...it, str: normText(it.str) }))
    .filter((it) => it.str);
  clean.sort((a, b) => b.y - a.y || b.x - a.x);
  const lines = [];
  for (const it of clean) {
    const tol = Math.max(2, 0.45 * (it.h || 8));
    let line = lines.find((l) => Math.abs(l.y - it.y) <= tol);
    if (!line) {
      line = { y: it.y, page: pageIndex, items: [] };
      lines.push(line);
    }
    line.items.push(it);
  }
  for (const l of lines) {
    l.items.sort((a, b) => b.x + b.w / 2 - (a.x + a.w / 2)); // right to left
    l.words = joinGlyphs(l.items);
    l.text = normText(l.words.map((w) => w.str).join(" "));
    l.tokens = l.words.flatMap((w) => w.str.split(" ")).filter(Boolean);
  }
  lines.sort((a, b) => b.y - a.y);
  return lines;
}

// Page headers and footers (the owner's name and address, "page 3 of 8") repeat on every page.
// They are taken out of the body, so they don't end up inside tables that cross a page break.
const KEEP_AT_EDGE = /^(?:פרק|חלק)\s|לא קיימים נתונים|^עמלות|^סה"כ|^אין$/;

function allLines(pages) {
  const per = pages.map((p, i) => buildLines(p.items || p, i));
  const n = per.length;
  const key = (t) => t.replace(/\d/g, "0").replace(/\s+/g, " ").trim();
  const edgeOf = (ls) => new Set([...ls.slice(0, 4), ...ls.slice(-4)]);
  const count = new Map();
  if (n >= 2) {
    for (const ls of per) {
      const keys = new Set([...edgeOf(ls)].map((l) => key(l.text)));
      for (const k of keys) count.set(k, (count.get(k) || 0) + 1);
    }
  }
  const limit = n >= 3 ? Math.max(3, Math.ceil(n * 0.5)) : 2;
  const body = [];
  const edges = [];
  for (const ls of per) {
    const edge = edgeOf(ls);
    for (const l of ls) {
      const repeated = n >= 2 && edge.has(l) && (count.get(key(l.text)) || 0) >= limit && !KEEP_AT_EDGE.test(l.text);
      (repeated ? edges : body).push(l);
    }
  }
  return { body, edges };
}

const KEYWORDS = ["עמלות", "חשבון", "ריבית", "יתרה", "אשראי", "הלוואות", "בנק"];

function looksVisual(lines) {
  let normal = 0;
  let reversed = 0;
  const text = lines.map((l) => l.text).join(" ");
  for (const k of KEYWORDS) {
    normal += text.split(k).length - 1;
    reversed += text.split([...k].reverse().join("")).length - 1;
  }
  return reversed > normal * 2 && reversed > 3;
}

// ---------- sections ----------

const CHAPTERS = {
  "א": "account",
  "ב": "deposits",
  "ג": "credit",
  "ד": "debits",
  "ה": "assets",
  "ו": "fees",
  "ז": "cards",
  "ח": "glossary",
};

// A chapter heading must carry its own title. This keeps out lines such as the glossary entry
// "פרק ה' - שיעור תשואה שנתי ..." that only mention a chapter.
const CHAPTER_TITLE = {
  account: /עובר ושב|עו"ש|כללי/,
  deposits: /פיקדונות|פקדונות|חסכונות|חיסכון/,
  credit: /אשראי|הלוואות/,
  debits: /זיכויים|חיובים/,
  assets: /נכסים|התחייבויות/,
  fees: /עמלות/,
  cards: /כרטיס/,
  glossary: /מילון|מונחים/,
};

// The short report ("דוח מקוצר") has parts (חלק א'-ג') and numbered sub-sections ("2. פיקדונות").
const SHORT_SUBS = [
  ["deposits", /^(?:פיקדונות|פקדונות)/],
  ["credit", /^אשראי/],
  ["fees", /^עמלות/],
  ["accountMore", /^נתוני עו"ש/],
];

function findSections(lines, short) {
  // The table of contents lists every chapter; the real chapter starts at the LAST occurrence of its heading.
  const marks = [];
  lines.forEach((l, idx) => {
    const m = l.text.match(/^פרק\s*([א-ח])['"]?\s*-?\s*(.*)$/);
    if (m) {
      const key = CHAPTERS[m[1]];
      if (key && CHAPTER_TITLE[key].test(m[2]) && m[2].length < 60) marks.push({ idx, key });
      return;
    }
    const s = l.text.match(/^חלק\s*([א-ה])['"]?\s*-?\s*(.*)$/);
    if (s) {
      marks.push({ idx, key: "part_" + s[1] });
      return;
    }
    if (short) {
      const n = l.text.match(/^(?:\.\s*\d|\d\s*\.)\s*(.+)$/);
      if (n && n[1].length < 40) {
        const sub = SHORT_SUBS.find(([, re]) => re.test(n[1]));
        if (sub) marks.push({ idx, key: sub[0] });
      }
    }
  });
  const last = new Map();
  for (const m of marks) last.set(m.key, m);
  let starts = [...last.values()].sort((a, b) => a.idx - b.idx);
  // A chapter with no content of its own is listed only in the table of contents. Its last heading
  // then comes before a heading of an earlier chapter, so it is dropped.
  const order = Object.values(CHAPTERS);
  const tocOnly = [];
  starts = starts.filter((m, i) => {
    const k = order.indexOf(m.key);
    const keep = k < 0 || !starts.slice(i + 1).some((n) => order.indexOf(n.key) >= 0 && order.indexOf(n.key) < k);
    if (!keep) tocOnly.push(m.key);
    return keep;
  });
  const sections = {};
  starts.forEach((m, i) => {
    const end = i + 1 < starts.length ? starts[i + 1].idx : lines.length;
    sections[m.key] = lines.slice(m.idx + 1, end);
  });
  // Some banks (Leumi) list every chapter in the table of contents but leave out the chapters that
  // have no data. Those are returned too, so the site can say "according to the report there is none".
  return { sections, tocOnly };
}

// ---------- helpers on lines ----------

const wordsOf = (line) => line.words || line.items;

function numTokens(line) {
  const out = [];
  for (const it of wordsOf(line)) {
    for (const t of it.str.split(" ")) {
      if (isNumToken(t)) out.push({ raw: t, value: parseNum(t), dec: decimals(t), x: it.x + it.w / 2 });
    }
  }
  return out;
}

function lastNumber(text) {
  const n = numbersIn(text);
  return n.length ? n[n.length - 1].value : null;
}

function amountAfterColon(text) {
  const idx = text.lastIndexOf(":");
  const part = idx >= 0 ? text.slice(idx + 1) : text;
  const n = numbersIn(part);
  if (n.length) return n[n.length - 1].value;
  // RTL extraction may put the amount before the colon ("1,234.56 :...")
  return lastNumber(text);
}

// The first number written right after a label ("יתרת עו"ש 45,974.97 ILS ...").
function numAfter(text, re) {
  const m = re.exec(text);
  if (!m) return null;
  const n = numbersIn(text.slice(m.index + m[0].length));
  return n.length ? n[0].value : null;
}

function percentIn(text) {
  const m = text.match(/(-?\d+(?:\.\d+)?)\s*%/) || text.match(/%\s*(-?\d+(?:\.\d+)?)/);
  return m ? Number(m[1]) : null;
}

// Horizontal center of the words that a label (which may span several words) covers.
function labelX(line, re) {
  const ws = wordsOf(line);
  let pos = 0;
  const spans = ws.map((w) => {
    const s = pos;
    pos += w.str.length + 1;
    return { s, e: s + w.str.length, w };
  });
  const m = re.exec(ws.map((w) => w.str).join(" "));
  if (!m) return null;
  const a = m.index;
  const b = m.index + m[0].length;
  const hit = spans.filter((sp) => sp.e > a && sp.s < b);
  if (!hit.length) return null;
  const left = Math.min(...hit.map((h) => h.w.x));
  const right = Math.max(...hit.map((h) => h.w.x + h.w.w));
  return (left + right) / 2;
}

// Read a table row under a header: each number goes to the column label closest to it.
function readRow(header, row, spec) {
  const labels = spec.map(([k, re]) => ({ k, x: labelX(header, re) })).filter((l) => l.x != null);
  const toks = numTokens(row);
  const out = {};
  if (labels.length < 2) {
    // no usable labels: right-to-left order
    spec.forEach(([k], i) => { if (toks[i]) out[k] = toks[i].value; });
    return out;
  }
  const best = {};
  for (const t of toks) {
    let near = null;
    for (const l of labels) if (!near || Math.abs(l.x - t.x) < Math.abs(near.x - t.x)) near = l;
    const d = Math.abs(near.x - t.x);
    if (!best[near.k] || d < best[near.k].d) best[near.k] = { v: t.value, d };
  }
  for (const [k, o] of Object.entries(best)) out[k] = o.v;
  return out;
}

// The first line after `i` that holds an amount (a number with decimals).
function valueRowAfter(ls, i, ahead = 4) {
  for (let j = i + 1; j < Math.min(ls.length, i + 1 + ahead); j++) {
    if (numTokens(ls[j]).some((t) => t.dec >= 2)) return ls[j];
  }
  return null;
}

// ---------- bank + meta ----------

// JavaScript's \b does not work with Hebrew letters, so whole words are matched
// with explicit "not a Hebrew letter" edges.
const W0 = "(?:^|[^\\u05d0-\\u05ea])";
const W1 = "(?:$|[^\\u05d0-\\u05ea])";
const word = (w) => W0 + w + W1;

const BANKS = [
  ["הפועלים", new RegExp("הפועלים|bankhapoalim|poalim", "gi")],
  ["לאומי", new RegExp(word("לאומי") + "|leumi\\.co\\.il|" + word("פפר") + "|pepper", "gi")],
  ["דיסקונט", new RegExp("דיסקונט|discountbank", "gi")],
  ["מזרחי טפחות", new RegExp("מזרחי|טפחות|mizrahi", "gi")],
  ["הבינלאומי", new RegExp("הבינלאומי|fibi", "gi")],
  ["אוצר החייל", new RegExp("אוצר החייל|bankotsar", "gi")],
  ["מרכנתיל", new RegExp("מרכנתיל|mercantile", "gi")],
  ["ירושלים", new RegExp("בנק ירושלים|bankjerusalem", "gi")],
  ["יהב", new RegExp(word("יהב") + "|bank-yahav", "gi")],
  ["מסד", new RegExp(word("מסד") + "|bankmassad", "gi")],
  ["וואן זירו", new RegExp("one ?zero|וואן זירו", "gi")],
  ["פאג\"י", new RegExp('פאג"י|פועלי אגודת', "gi")],
];

// Israeli bank numbers (the first part of an account number).
const BANK_CODES = {
  4: "יהב",
  10: "לאומי",
  11: "דיסקונט",
  12: "הפועלים",
  14: "אוצר החייל",
  17: "מרכנתיל",
  18: "וואן זירו",
  20: "מזרחי טפחות",
  31: "הבינלאומי",
  46: "מסד",
  52: "פאג\"י",
  54: "ירושלים",
};

function bankFromCode(text, edges) {
  const labeled = [
    /מס['.]?\s*בנק:?\s*,?\s*(\d{1,3})(?!\d)/,
    /מס['.]?\s*לקוח:?\s*(\d{2})-\d{3}-/,
    /מס['.]?\s*חשבון,\s*מס['.]?\s*בנק\s*ומס['.]?\s*סניף\s*(\d{1,3})\//,
  ];
  for (const re of labeled) {
    const m = text.match(re);
    if (m && BANK_CODES[Number(m[1])]) return BANK_CODES[Number(m[1])];
  }
  // a page header or footer that starts with the account number: "014-350-123456"
  for (const l of edges) {
    const m = l.text.match(/(?:^|\s)0?(\d{2})-\d{3}-\d{4,9}(?:\s|$)/);
    if (m && BANK_CODES[Number(m[1])]) return BANK_CODES[Number(m[1])];
  }
  return null;
}

function detectBank(text, edges = []) {
  const byCode = bankFromCode(text, edges);
  if (byCode) return byCode;
  // Take the bank named most often (other banks show up in transfers).
  // "ביטוח לאומי" (National Insurance) and "לאומי קארד" are not Bank Leumi.
  const t = text.replace(/ב(?:י)?טוח לאומי|לאומי קארד|ב"ל/g, " ");
  let best = null;
  for (const [name, re] of BANKS) {
    const n = (t.match(re) || []).length;
    if (n && (!best || n > best.n)) best = { name, n };
  }
  return best ? best.name : null;
}

const CARD_COMPANIES = [
  ["כאל", new RegExp('כ\\.א\\.ל|' + word("כאל") + "|ויזה כאל|דיינרס")],
  ["ישראכרט", new RegExp("ישראכרט|ישרכארט|isracard|אמריקן אקספרס", "i")],
  ["מקס", new RegExp(word("מקס") + "|max it|(?:^|[^a-z])max(?:[^a-z]|$)|לאומי קארד", "i")],
];

function companiesIn(lines, into) {
  for (const l of lines) {
    for (const [name, re] of CARD_COMPANIES) if (re.test(l.text)) into.add(name);
  }
}

// ---------- the banking ID report ----------

const TYPE_RE = /(?:דו"ח|דוח)\s*(?:שנתי\s*)?(מקוצר|מפורט|מורחב)/;

// The page counter: "עמוד 3 מתוך 11" or "1/3".
function pageCounters(lines) {
  const out = [];
  for (const l of lines) {
    const m = l.text.match(/עמוד\s*(\d{1,3})\s*מתוך\s*(\d{1,3})/) || l.text.match(/^(\d{1,2})\s*\/\s*(\d{1,2})$/);
    if (m && Number(m[1]) >= 1 && Number(m[1]) <= Number(m[2])) out.push({ page: l.page, n: Number(m[1]), of: Number(m[2]) });
  }
  return out;
}

export function parseBankReport(pages) {
  let { body: lines, edges } = allLines(pages);
  let visual = false;
  if (looksVisual(lines)) {
    visual = true;
    const fix = (l) => {
      const words = wordsOf(l).map((w) => ({ ...w, str: fixVisualOrder(w.str) }));
      return { ...l, words, text: normText(fixVisualOrder(l.text)), tokens: words.flatMap((w) => w.str.split(" ")) };
    };
    lines = lines.map(fix);
    edges = edges.map(fix);
  }
  const fullText = lines.map((l) => l.text).join("\n");
  const allText = fullText + "\n" + edges.map((l) => l.text).join("\n");
  const found = new Set(); // which fields came from the file
  const model = {
    meta: { bank: detectBank(allText, edges), year: null, type: null, visual, pages: pages.length, totalPages: null, missingPages: [] },
    account: { balance: null, avgBalance: null, avgRate: null, interestNet: null },
    overdraft: { interestPaid: null, rate: null, avgDebit: null },
    credit: { lineUsed: null, lineLimit: null, lineRate: null },
    mortgageBalance: null,
    loans: [],
    fees: [],
    feeTotal: null,
    securities: { custodyFee: null, custodyRate: null, value: null, avgValue: null, tradingFees: null },
    cards: { bankCardFees: null, companies: [] },
    fx: { bankFees: null },
    sections: [],
    emptySections: [],
    found,
  };

  // year and report type
  const ym = allText.match(/לשנת\s*(20\d\d)/) || allText.match(/ליום\s*,?\s*\(?\s*31\/12\/(\d{2,4})/) || allText.match(/31\/12\/(20\d\d|\d\d)(?!\d)/);
  if (ym) model.meta.year = ym[1].length === 2 ? 2000 + Number(ym[1]) : Number(ym[1]);
  const tm = fullText.match(TYPE_RE) || allText.match(TYPE_RE);
  if (tm) model.meta.type = tm[1] === "מקוצר" ? "short" : "detailed";
  const short = model.meta.type === "short";

  // pages missing from the file (a report printed or saved without its first pages)
  const counters = pageCounters([...edges, ...lines]);
  if (counters.length) {
    const total = Math.max(...counters.map((c) => c.of));
    if (total > pages.length && total <= 80) {
      model.meta.totalPages = total;
      const seen = new Set(counters.map((c) => c.n));
      const pagesWithCounter = new Set(counters.map((c) => c.page));
      if (pagesWithCounter.size === pages.length) {
        for (let p = 1; p <= total; p++) if (!seen.has(p)) model.meta.missingPages.push(p);
      }
    }
  }

  const { sections: sec, tocOnly } = findSections(lines, short);
  model.sections = Object.keys(sec);
  // chapters with no data, only when no page is missing from the file
  model.emptySections = model.meta.totalPages ? [] : tocOnly;
  if (!model.meta.type && Object.keys(sec).some((k) => CHAPTER_TITLE[k])) model.meta.type = "detailed";

  const setAccount = (vals) => {
    for (const [k, v] of Object.entries(vals)) {
      if (v != null && k in model.account) { model.account[k] = v; found.add("account." + k); }
    }
  };

  // ---- chapter A: current account ----
  const ACCOUNT_SPEC = [
    ["balance", /יתרת עו"ש/],
    ["avgBalance", /יתרה חודשית/],
    ["avgRate", /שיעור ריבית/],
    ["interestNet", /סך הכנסות|הוצאות מריבית/],
  ];
  const acc = sec.account || [];
  for (let i = 0; i < acc.length; i++) {
    const l = acc[i];
    if (/יתרת עו"ש ליום/.test(l.text) && /ממוצע/.test(l.text)) {
      const row = valueRowAfter(acc, i);
      if (row) setAccount(readRow(l, row, ACCOUNT_SPEC));
      break;
    }
  }

  // ---- short report: balances (part B) and activity (part C) ----
  if (short) {
    for (const l of sec.part_ב || []) {
      const t = l.text;
      const bal = numAfter(t, /יתרת עו"ש/);
      if (bal != null && model.account.balance == null) setAccount({ balance: bal });
      const lim = numAfter(t, /מסגרת אשראי בחשבון (?:ה)?עובר ושב/);
      if (lim != null) { model.credit.lineLimit = lim; found.add("credit.lineLimit"); }
      const mort = numAfter(t, /הלוואות לדיור/);
      if (mort) { model.mortgageBalance = Math.abs(mort); found.add("mortgageBalance"); }
      const other = numAfter(t, /הלוואות אחרות/);
      if (other) model.loans.push({ name: "הלוואות אחרות", balance: Math.abs(other), rate: null, monthsLeft: null, fromFile: true });
    }
    const pc = sec.part_ג || [];
    let creditRows = false;
    for (let i = 0; i < pc.length; i++) {
      const t = pc[i].text;
      if (/יתרה חודשית ממוצעת/.test(t) && /שיעור ריבית/.test(t)) {
        const row = pc.slice(i + 1, i + 4).find((r) => /^עו"ש/.test(r.text) && numTokens(r).length);
        if (row && model.account.avgBalance == null) {
          setAccount(readRow(pc[i], row, ACCOUNT_SPEC.slice(1)));
        }
      } else if (/^מסגרות אשראי מנוצלות/.test(t)) {
        creditRows = true;
      } else if (creditRows && /^עו"ש/.test(t)) {
        creditRows = false;
        const n = numbersIn(t);
        if (n.length && n[0].value) { model.overdraft.avgDebit = Math.abs(n[0].value); found.add("overdraft.avgDebit"); }
        if (n.length >= 2 && n[n.length - 1].value) { model.overdraft.interestPaid = Math.abs(n[n.length - 1].value); found.add("overdraft.interestPaid"); }
        if (n.length >= 3 && n[1].value > 0 && n[1].value < 40) { model.overdraft.rate = n[1].value; found.add("overdraft.rate"); }
      } else if (/^סך הלוואות לדיור/.test(t) && model.mortgageBalance == null) {
        const n = numbersIn(t);
        if (n.length && n[0].value) { model.mortgageBalance = Math.abs(n[0].value); found.add("mortgageBalance"); }
      } else if (/^סך הלוואות אחרות/.test(t) && !model.loans.length) {
        const n = numbersIn(t);
        if (n.length && n[0].value) model.loans.push({ name: "הלוואות אחרות", balance: Math.abs(n[0].value), rate: null, monthsLeft: null, fromFile: true });
      } else if (/^תיק ני"ע/.test(t)) {
        const n = numbersIn(t);
        if (n.length && n[0].value > 0) { model.securities.avgValue = n[0].value; found.add("securities.avgValue"); }
      }
    }
  }

  const a = model.account;
  if (a.avgBalance != null && a.avgBalance < 0) {
    model.overdraft.avgDebit = Math.abs(a.avgBalance);
    found.add("overdraft.avgDebit");
  }
  if (a.interestNet != null && a.interestNet < 0) {
    model.overdraft.interestPaid = Math.abs(a.interestNet);
    found.add("overdraft.interestPaid");
  }
  if (a.avgRate != null && a.avgBalance != null && a.avgBalance < 0 && a.avgRate > 0) {
    model.overdraft.rate = a.avgRate;
    found.add("overdraft.rate");
  }

  // ---- chapter C: credit ----
  const cr = sec.credit || [];
  // loans that are not housing loans, one block each: "הלוואה 1 מתוך 2"
  const loanStarts = [];
  cr.forEach((l, i) => { if (/^הלוואה\s*\d+\s*מתוך\s*\d+/.test(l.text)) loanStarts.push(i); });
  loanStarts.forEach((s, k) => {
    const block = cr.slice(s, k + 1 < loanStarts.length ? loanStarts[k + 1] : cr.length);
    let nominal = null;
    let adjusted = null;
    let balance = null;
    let principal = null;
    let end = null;
    for (const l of block) {
      const t = l.text;
      if (/שיעור ריבית נומינלית/.test(t) && nominal == null) nominal = percentIn(t);
      else if (/שיעור ריבית מתואמת/.test(t) && adjusted == null) adjusted = percentIn(t);
      else if (/^סה"כ יתרות/.test(t) && balance == null) {
        const n = numbersIn(t);
        if (n.length) balance = Math.abs(n[0].value);
      } else if (/^קרן ההלוואה/.test(t) && principal == null) {
        const n = numbersIn(t);
        if (n.length) principal = Math.abs(n[0].value);
      } else if (/^מועד פירעון/.test(t) && !end) {
        const d = t.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
        if (d) end = { m: Number(d[2]), y: Number(d[3]) };
      }
    }
    const bal = balance ?? principal;
    if (!bal) return;
    let monthsLeft = null;
    if (end && model.meta.year) {
      const m = (end.y - model.meta.year) * 12 + (end.m - 12);
      if (m > 0) monthsLeft = m;
    }
    model.loans.push({ name: `הלוואה ${k + 1}`, balance: bal, rate: adjusted ?? nominal, monthsLeft, fromFile: true });
  });
  for (const l of cr) {
    if (/ניצול מסגרת אשראי/.test(l.text)) {
      const v = amountAfterColon(l.text);
      if (v != null) { model.credit.lineUsed = v; found.add("credit.lineUsed"); }
    } else if (/יתרת הלוואות לדיור/.test(l.text)) {
      const v = amountAfterColon(l.text);
      if (v != null && v !== 0) { model.mortgageBalance = Math.abs(v); found.add("mortgageBalance"); }
    } else if (/יתרת הלוואות אחרות/.test(l.text)) {
      const v = amountAfterColon(l.text);
      if (v && !loanStarts.length) model.loans.push({ name: "הלוואות אחרות", balance: Math.abs(v), rate: null, monthsLeft: null, fromFile: true });
    } else if (/מסגרת/.test(l.text) && /ריבית|%/.test(l.text)) {
      const nums = numbersIn(l.text);
      const rate = nums.find((n) => n.value > 0 && n.value < 40 && n.dec >= 2);
      const limit = nums.filter((n) => n.value >= 500).sort((x, y) => y.value - x.value)[0];
      if (limit) { model.credit.lineLimit = limit.value; found.add("credit.lineLimit"); }
      if (rate) { model.credit.lineRate = rate.value; found.add("credit.lineRate"); }
    } else if (!loanStarts.length && /הלוואה|הלוואות/.test(l.text) && !/לדיור/.test(l.text) && /\d{2}\/\d{2}\/\d{2,4}/.test(l.text)) {
      const nums = numbersIn(l.text);
      const rate = nums.find((n) => n.value > 0 && n.value < 40 && n.dec >= 2 && n.value !== Math.round(n.value));
      const bal = nums.filter((n) => n.value >= 500).sort((x, y) => y.value - x.value)[0];
      if (bal) model.loans.push({ name: "הלוואה", balance: bal.value, rate: rate ? rate.value : null, monthsLeft: null, fromFile: true });
    }
  }
  if (model.loans.length) found.add("loans");

  // ---- card companies: direct debits (chapter D), card credit lines (chapter C), bank cards (chapter G) ----
  const companies = new Set();
  companiesIn(sec.debits || [], companies);
  companiesIn(cr, companies);
  companiesIn(sec.cards || [], companies);
  model.cards.companies = [...companies];

  // ---- chapter E: securities ----
  const as = sec.assets || [];
  let valueX = null;
  for (let i = 0; i < as.length; i++) {
    const l = as[i];
    if (/יתרת תיק ניירות ערך חודשית ממוצעת/.test(l.text)) {
      const own = lastNumber(l.text);
      const next = as[i + 1] ? numTokens(as[i + 1]) : [];
      const v = own != null && own > 100 ? own : next.length ? next[0].value : null;
      if (v != null) { model.securities.avgValue = v; found.add("securities.avgValue"); }
    }
    if (/שווי (?:אחזקה|החזקה)/.test(l.text) && !/^"/.test(l.text) && !/:$/.test(l.text)) valueX = labelX(l, /שווי (?:אחזקה|החזקה)/);
    if (/^סה"כ תיק:?/.test(l.text) || /סה"כ תיק:/.test(l.text)) {
      const toks = numTokens(l);
      const two = toks.filter((t) => t.dec === 2);
      let v = null;
      if (valueX != null && two.length) {
        v = two.reduce((b, t) => (!b || Math.abs(t.x - valueX) < Math.abs(b.x - valueX) ? t : b), null).value;
      } else if (two.length) v = two[0].value;
      if (v != null) { model.securities.value = v; found.add("securities.value"); }
    }
  }

  // ---- chapter F: fees ----
  const fe = sec.fees || [];
  const secStart = fe.findIndex((l) => /קנייה,? מכירה,? פדיון ודמי ניהול/.test(l.text) && !/למעט/.test(l.text));
  const general = secStart >= 0 ? fe.slice(0, secStart) : fe;
  // securities fees (custody)
  for (const l of secStart >= 0 ? fe.slice(secStart + 1) : []) {
    const t = l.text;
    if (/סה"כ שנתי/.test(t)) {
      const v = lastNumber(t);
      if (v != null) {
        model.securities.custodyFee = (model.securities.custodyFee || 0) + v;
        found.add("securities.custodyFee");
      }
    } else {
      const toks = numTokens(l);
      const rate = toks.find((x) => x.dec === 2 && x.value > 0 && x.value < 3);
      const big = toks.find((x) => x.value > 1000);
      if (rate && big && toks.length >= 3) {
        model.securities.custodyRate = Math.max(model.securities.custodyRate || 0, rate.value);
        found.add("securities.custodyRate");
      }
    }
  }
  // Layout 1 (Hapoalim): "• fee name" and then "שנתי: amount".
  let fees = [];
  let group = null;
  let current = null;
  for (const l of general) {
    const t = l.text;
    if (isGroupHeading(t)) { group = t.replace(/:$/, ""); continue; }
    if (/^•/.test(t) || /^[••]/.test(wordsOf(l)[0]?.str || "")) {
      current = { name: t.replace(/^•\s*/, "").slice(0, 90), group, annual: null, fromFile: true };
      fees.push(current);
      continue;
    }
    if (current && current.annual == null && /^שנתי:?/.test(t)) {
      const v = lastNumber(t);
      if (v != null) current.annual = v;
    }
  }
  fees = fees.filter((f) => f.annual != null);
  // Layout 2 (most banks): a table with a row per fee and a total row ("סה"כ לתקופה").
  const table = readFeeTable(general);
  if (!fees.length) fees = table.fees;
  if (table.total != null) { model.feeTotal = table.total; found.add("feeTotal"); }
  // Layout 3: "label ..... amount" lines
  if (!fees.length && table.total == null) {
    for (const l of general) {
      const nums = numbersIn(l.text);
      if (nums.length === 1 && HEB.test(l.text) && !/סה"כ|מחצית|גובה עמלה|עמוד|מתוך/.test(l.text)) {
        fees.push({ name: l.text.replace(nums[0].raw, "").replace(/[:.\s]+$/, "").trim(), group: null, annual: nums[0].value, fromFile: true });
      }
    }
  }
  model.fees = fees.filter((f) => f.annual != null).map((f) => ({ ...f, category: categorizeFee(f) }));
  if (model.fees.length) found.add("fees");

  const sumCat = (c) => model.fees.filter((f) => f.category === c).reduce((s, f) => s + f.annual, 0);
  if (model.fees.some((f) => f.category === "card")) { model.cards.bankCardFees = sumCat("card"); found.add("cards.bankCardFees"); }
  if (model.fees.some((f) => f.category === "fx")) { model.fx.bankFees = sumCat("fx"); found.add("fx.bankFees"); }

  // ---- chapter G: cards issued by the bank ----
  // Card fees listed here are added as fee items, unless chapter F already listed card fees.
  const cg = sec.cards || [];
  if (cg.length && !cg.some((l) => /לא קיימים נתונים/.test(l.text)) && !model.fees.some((f) => f.category === "card")) {
    let n = 0;
    for (const l of cg) {
      if (/דמי כרטיס/.test(l.text)) {
        const v = lastNumber(l.text);
        if (v != null && v > 0) {
          model.fees.push({ name: `דמי כרטיס (כרטיס בנקאי ${++n})`, group: "כרטיסי חיוב", annual: v, category: "card", fromFile: true });
          found.add("cards.bankCardFees");
        }
      }
    }
    if (n) model.cards.bankCardFees = model.fees.filter((f) => f.category === "card").reduce((s, f) => s + f.annual, 0);
  }

  model.recognized = !!(model.meta.type || model.sections.length >= 2 || found.size >= 3);
  return model;
}

function isGroupHeading(t) {
  return /^עמלות\s/.test(t) && !/המשך|כללי|למעט/.test(t) && numbersIn(t).length === 0;
}

// Words of the column headings in fee tables; a line made of them is not part of a fee name.
const FEE_HEAD = /שם העמלה|גובה|מחצית|ששולם|שבוצעו|עסקה|בגין|פעולות|\(סכום|\)סכום|שיעור\(|שיעור\)|^שנתי$|^עמלה מס|^בפועל$/;
const CURRENCY = /\s*(?:₪|ILS|ש"ח|NIS)\s*/g;

// Fee tables: each fee is a row of numbers; the yearly amount sits in the same column as the
// yearly total on the "סה"כ" row. A long fee name wraps onto lines above or below its row.
function readFeeTable(lines) {
  const isTotal = (t) => /^סה"כ(?:\s*לתקופה)?(?:[\s:]|$)/.test(t) && numbersIn(t).length > 0;
  const totals = lines.filter((l) => isTotal(l.text));
  const colOf = (l) => {
    const toks = numTokens(l);
    return toks.length ? Math.min(...toks.map((t) => t.x)) : null;
  };
  const colX = totals.length ? colOf(totals[totals.length - 1]) : null;
  const out = { fees: [], total: null };
  if (colX == null) return out;
  const near = (l) => {
    let best = null;
    for (const t of numTokens(l)) if (!best || Math.abs(t.x - colX) < Math.abs(best.x - colX)) best = t;
    return best && Math.abs(best.x - colX) <= 35 ? best : null;
  };
  out.total = near(totals[totals.length - 1])?.value ?? null;

  // Walk the table: rows, wrapped name parts ("orphans") and group headings.
  const items = [];
  let group = null;
  for (const l of lines) {
    const t = l.text;
    if (isTotal(t)) { items.push({ kind: "break" }); continue; }
    if (isGroupHeading(t)) { group = t.replace(/:$/, ""); items.push({ kind: "break" }); continue; }
    if (/מחצית|^עמלות\s*-\s*כללי|למעט/.test(t)) continue;
    const toks = numTokens(l);
    if (toks.length) {
      const v = near(l);
      if (!v) continue;
      const name = t.split(" ").filter((w) => !isNumToken(w)).join(" ").replace(CURRENCY, " ").replace(/\s+/g, " ").trim();
      // right edge of the numbers: a name part must sit to the right of it
      const numRight = Math.max(...wordsOf(l).filter((w) => /\d/.test(w.str) || /^(?:₪|ILS|ש"ח|NIS)$/.test(w.str)).map((w) => w.x + w.w));
      items.push({ kind: "row", line: l, value: v.value, own: HEB.test(name) ? name : "", parts: [], group, numRight });
    } else if (HEB.test(t) && !FEE_HEAD.test(t) && t.length < 60) {
      items.push({ kind: "orphan", line: l, text: t, left: Math.min(...wordsOf(l).map((w) => w.x)) });
    }
  }
  // Give each wrapped name part to a row: the row above if it already has a name of its own
  // (names written from the top of the cell); a row with no name of its own takes the parts
  // around it (names centered in the cell). Between two such rows, the closer one wins.
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.kind !== "orphan") continue;
    let up = null;
    let down = null;
    for (let j = i - 1; j >= 0; j--) { if (items[j].kind === "break") break; if (items[j].kind === "row") { up = items[j]; break; } }
    for (let j = i + 1; j < items.length; j++) { if (items[j].kind === "break") break; if (items[j].kind === "row") { down = items[j]; break; } }
    let to = null;
    if (up && !down) to = up;
    else if (down && !up) to = down;
    else if (up && down) {
      if (up.own && down.own) to = up;
      else if (!up.own && down.own) to = up;
      else {
        const sameUp = up.line.page === it.line.page;
        const sameDown = down.line.page === it.line.page;
        if (sameUp && sameDown) to = Math.abs(up.line.y - it.line.y) <= Math.abs(down.line.y - it.line.y) ? up : down;
        else to = sameDown ? down : up;
      }
    }
    // text inside the number columns ("חישוב תקופתי") is not part of the name
    if (to && it.left > to.numRight - 2) to.parts.push(it);
  }
  for (const r of items) {
    if (r.kind !== "row") continue;
    const pieces = [...r.parts.map((p) => ({ y: p.line.y, page: p.line.page, text: p.text })), { y: r.line.y, page: r.line.page, text: r.own }]
      .filter((p) => p.text)
      .sort((a, b) => a.page - b.page || b.y - a.y);
    let name = "";
    for (const p of pieces) name = !name ? p.text : /[-/]$/.test(name) ? name + p.text : name + " " + p.text;
    if (!name) continue;
    out.fees.push({ name: name.replace(/ח-ן/g, "חשבון").slice(0, 90), group: r.group, annual: r.value, fromFile: true });
  }
  return out;
}

export function categorizeFee(f) {
  const n = (f.name || "") + " " + (f.group || "");
  if (/הקצאת אשראי/.test(n)) return "creditAllocation";
  if (/מט"ח|מטבע חוץ|המרה|חליפין|לחו"ל|SWIFT|סוויפט/i.test(n)) return "fx";
  if (/דמי כרטיס|כרטיסי חיוב|כרטיס חיוב/.test(n) && !/חיוב בכרטיס אשראי/.test(n)) return "card";
  if (/ניירות ערך|ני"ע|דמי משמרת/.test(n)) return "securities";
  if (/הלוואה|פירעון מוקדם|פרעון מוקדם|ערבות|טיפול באשראי/.test(n)) return "loan";
  return "account";
}

// ---------- the housing loan annual report (beta: no sample seen yet) ----------

const TRACKS = [
  ["prime", /פריים|prime/i],
  ["fixedUnlinked", /קבועה\s*(?:לא|שאינה)\s*צמודה|קל"צ/],
  ["fixedLinked", /קבועה\s*צמודה/],
  ["variableUnlinked", /משתנה\s*(?:לא|שאינה)\s*צמודה/],
  ["variableLinked", /משתנה\s*צמודה/],
];

export function parseMortgageReport(pages) {
  const { body: lines } = allLines(pages);
  const tracks = [];
  for (const l of lines) {
    const tr = TRACKS.find(([, re]) => re.test(l.text));
    if (!tr) continue;
    const nums = numbersIn(l.text);
    const rate = nums.find((n) => n.dec >= 2 && n.value > -3 && n.value < 15 && Math.abs(n.value) < 15 && n.value !== Math.round(n.value));
    const bal = nums.filter((n) => n.value >= 1000).sort((x, y) => y.value - x.value)[0];
    if (bal && rate) tracks.push({ track: tr[0], balance: bal.value, rate: rate.value, monthsLeft: null, fromFile: true });
  }
  return { tracks, recognized: tracks.length > 0 };
}
