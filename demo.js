// demo.js — a made-up account, to show what the results look like before uploading anything.
// All the numbers here are invented. They are typical, so the example looks like a real one.

import { emptyData } from "./data.js";

export function demoData() {
  const d = emptyData();
  d.meta = { ...d.meta, bank: "בנק לדוגמה", year: 2025, type: "detailed", banks: ["בנק לדוגמה"] };
  d.fees = [
    { name: "דמי ניהול חשבון", annual: 130.8, category: "account", fromFile: true },
    { name: "פעולה באמצעות פקיד", annual: 63, category: "account", fromFile: true },
    { name: "עמלת הקצאת אשראי", annual: 60, category: "creditAllocation", fromFile: true },
  ];
  d.feeTotal = 253.8;
  d.overdraft = { interestPaid: 742, rate: 13.9, avgDebit: 5300 };
  d.cards = {
    companies: ["ישראכרט"],
    entries: [{ company: "ישראכרט", monthlyFee: 14.9, fxSpend: 6000, fxRate: 3, creditInterest: "", checked: true }],
  };
  d.loans = [{ name: "הלוואה מהבנק", balance: 28000, rate: 10.5, years: 3, source: "report" }];
  d.securities = { custodyRate: 0.45, value: 85000, avgValue: "", custodyFee: 383 };
  return d;
}
