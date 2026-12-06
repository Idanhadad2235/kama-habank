// Tests for the report reader, on made-up pages (no real report is used here).
// Run: node tests/parser.test.mjs
import assert from "node:assert/strict";
import { parseBankReport, parseMortgageReport } from "../parser.js";

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log("ok - " + name);
}

// One text piece, as pdf.js gives it. x is the left edge.
const it = (str, x, y, w = str.length * 4.5) => ({ str, x, y, w, h: 8 });
// A word stored letter by letter (as some banks' PDFs do). xRight is the right edge of the word.
function glyphs(word, xRight, y, size = 5) {
  return [...word].map((ch, i) => ({ str: ch, x: xRight - (i + 1) * size, y, w: size * 0.9, h: 8 }));
}
// The page header that repeats on every page: a name and a page counter.
const header = (n, of) => [it("ישראל ישראלי 123", 450, 800), it(`מס. לקוח 10-123-45678/1 עמוד ${n} מתוך ${of}`, 300, 790)];

test("detailed report: account row, fee table with wrapped names, bank number, card company", () => {
  const p1 = [
    ...header(1, 3),
    it("דוח מפורט לשנת 2025", 400, 760),
    it("פרק א' - חשבון עובר ושב", 420, 740),
    it("פרק ה' - נכסים והתחייבויות אחרים", 380, 730),
    it("פרק א' - חשבון עובר ושב", 420, 700),
    it("מס' חשבון, מס' בנק ומס' סניף 10/123/330/12345", 250, 690),
    it("יתרת עו\"ש ליום הדוח", 460, 680, 70),
    it("יתרה חודשית ממוצעת", 300, 680, 70),
    it("שיעור ריבית", 200, 680, 45),
    it("סך הכנסות/הוצאות מריבית והצמדה", 30, 680, 90),
    it("1,000.00", 470, 665, 35),
    it("2,000.50", 315, 665, 35),
  ];
  const p2 = [
    ...header(2, 3),
    it("פרק ו' - עמלות", 460, 700),
    it("עמלות עובר ושב", 470, 690),
    it("דמי ניהול-", 500, 680, 45),
    it("6", 400, 680, 5), it("30.00", 325, 680, 20), it("6", 260, 680, 5), it("30.00", 185, 680, 20), it("12", 118, 680, 8), it("60.00", 40, 680, 20),
    it("ח-ן", 520, 670, 25),
    it("עמלת שורה", 500, 660, 45),
    it("1", 118, 660, 5), it("5.00", 42, 660, 18),
    it("סה\"כ לתקופה", 490, 650, 50),
    it("30.00", 325, 650, 20), it("35.00", 185, 650, 20), it("65.00", 40, 650, 20),
  ];
  const p3 = [
    ...header(3, 3),
    it("פרק ז' - כרטיסי חיוב שהנפיק הבנק", 380, 700),
    it("שם חברת כרטיסי האשראי: מקס ויזה", 330, 690),
    it("פרק ח' - מילון מונחים", 420, 600),
  ];
  const m = parseBankReport([{ items: p1 }, { items: p2 }, { items: p3 }]);
  assert.equal(m.meta.bank, "לאומי");
  assert.equal(m.meta.year, 2025);
  assert.equal(m.meta.type, "detailed");
  assert.deepEqual(m.meta.missingPages, []);
  assert.equal(m.account.balance, 1000);
  assert.equal(m.account.avgBalance, 2000.5);
  assert.equal(m.account.avgRate, null);
  assert.deepEqual(m.fees.map((f) => [f.name, f.annual]), [["דמי ניהול-חשבון", 60], ["עמלת שורה", 5]]);
  assert.equal(m.feeTotal, 65);
  assert.deepEqual(m.cards.companies, ["מקס"]);
  // chapter E is only in the table of contents: no data in it
  assert.deepEqual(m.emptySections, ["assets"]);
  assert.ok(!m.sections.includes("assets"));
  // the repeated page header is not read as data
  assert.ok(!m.fees.some((f) => /ישראלי/.test(f.name)));
});

test("names centered around the row, missing first pages, bank number in the footer", () => {
  const foot = (n) => it(`014-350-123456 עמוד ${n} מתוך 4`, 300, 40);
  const p3 = [
    it("פרק ג' - אשראי", 460, 700),
    it("הלוואה 1 מתוך 1", 470, 690),
    it("מועד פירעון 28/02/2027", 420, 680),
    it("שיעור ריבית נומינלית 4.5000%", 400, 670),
    it("שיעור ריבית מתואמת 4.6000%", 400, 660),
    it("סה\"כ יתרות -12,000.00 0.00", 380, 650),
    foot(3),
  ];
  const p4 = [
    it("ליום 31/12/2025", 300, 760),
    it("פרק ו' - עמלות", 460, 700),
    it("עמלות עובר ושב", 470, 690),
    it("השלמה לעמלת", 505, 662, 50),
    it("0.00", 447, 657, 16), it("12", 119, 657, 9), it("8.00", 57, 657, 15),
    it("מינימום", 515, 652, 35),
    it("פעולה בערוץ ישיר", 495, 636, 65),
    it("0.00", 447, 636, 16), it("3", 119, 636, 5), it("0.00", 57, 636, 15),
    it("סה\"כ לתקופה", 490, 620, 50),
    it("8.00", 57, 620, 15),
    foot(4),
  ];
  const m = parseBankReport([{ items: p3 }, { items: p4 }]);
  assert.equal(m.meta.bank, "אוצר החייל");
  assert.equal(m.meta.totalPages, 4);
  assert.deepEqual(m.meta.missingPages, [1, 2]);
  assert.deepEqual(m.fees.map((f) => [f.name, f.annual]), [["השלמה לעמלת מינימום", 8], ["פעולה בערוץ ישיר", 0]]);
  assert.equal(m.feeTotal, 8);
  assert.equal(m.loans.length, 1);
  assert.equal(m.loans[0].balance, 12000);
  assert.equal(m.loans[0].rate, 4.6);
  assert.equal(m.loans[0].monthsLeft, 14);
});

test("short report stored letter by letter: balance, fee row, text in number columns stays out of the name", () => {
  const p1 = [
    it("1/1", 280, 820),
    it("דוח מקוצר לשנת 2025", 400, 780),
    it("מס' בנק: ,11 מס' סניף: ,097", 350, 770),
    it("חלק ב' - יתרות ליום 31/12/2025", 380, 740),
    ...glyphs("יתרת", 520, 730), ...glyphs("עו''ש", 495, 730),
    it("45,974.97", 360, 730, 38), it("ILS", 300, 730, 13),
    it("חלק ג' - פעילות בחשבון", 400, 700),
    it(".4 עמלות", 480, 690, 30),
    it("עמלות עובר ושב", 470, 680),
    ...glyphs("עמלת", 451, 670), ...glyphs("ביטול", 425, 670),
    it("11.10", 294, 670, 17), it("ILS", 219, 670, 13), it("6", 209, 670, 4), it("1.85", 101, 670, 14),
    it("חישוב תקופתי", 265, 660, 46),
    ...glyphs("סה\"כ", 522, 650),
    it("11.10", 294, 650, 17), it("ILS", 219, 650, 13),
    it(".5 נתוני עו\"ש נוספים", 440, 640),
  ];
  const m = parseBankReport([{ items: p1 }]);
  assert.equal(m.meta.type, "short");
  assert.equal(m.meta.bank, "דיסקונט");
  assert.equal(m.account.balance, 45974.97);
  assert.deepEqual(m.fees.map((f) => [f.name, f.annual]), [["עמלת ביטול", 11.1]]);
  assert.equal(m.feeTotal, 11.1);
});

test("mortgage report reader: one row per track", () => {
  const items = [
    it("פריים", 500, 700, 25), it("120,000.00", 300, 700, 45), it("4.25", 200, 700, 18),
    it("קבועה לא צמודה", 470, 690, 60), it("80,000.00", 300, 690, 40), it("4.80", 200, 690, 18),
  ];
  const m = parseMortgageReport([{ items }]);
  assert.deepEqual(m.tracks.map((t) => [t.track, t.balance, t.rate]), [["prime", 120000, 4.25], ["fixedUnlinked", 80000, 4.8]]);
});

console.log(`\n${passed} tests passed`);
