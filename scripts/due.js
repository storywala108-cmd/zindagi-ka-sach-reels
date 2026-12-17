// What should this scheduled run do? Prints mode=publish | stock | none (and the slot) for the workflow.
// GitHub skips most runs of a once-a-day cron (2026-12-16: 5 of ~16 ran), so the workflow looks every half hour and this
// decides from the saved state: a 9 AM / 6 PM IST slot that has no reel yet → publish, otherwise stock every 4 hours.
'use strict';
const fs = require('fs');
const path = require('path');

const LOGS = path.resolve(__dirname, '..', 'logs');
const SLOTS = [8 * 60 + 45, 17 * 60 + 45]; // IST minutes of the day
const LATE_OK = 7 * 60; // a missed slot is still served this many minutes later
const STOCK_EVERY = 4 * 60;

function decide(nowMs, lastSlot, lastStockMs) {
  const ist = new Date(nowMs + 5.5 * 3600e3), min = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const day = (d) => new Date(ist.getTime() - d * 864e5).toISOString().slice(0, 10);
  const passed = [1, 0].flatMap((d) => SLOTS.map((m, k) => ({ id: `${day(d)}-${k ? 'PM' : 'AM'}`, ago: min - m + d * 1440 }))).filter((s) => s.ago >= 0);
  const slot = passed[passed.length - 1];
  if (slot.ago <= LATE_OK && slot.id !== lastSlot) return { mode: 'publish', slot: slot.id };
  if (nowMs - lastStockMs >= STOCK_EVERY * 60e3) return { mode: 'stock', slot: '' };
  return { mode: 'none', slot: '' };
}
const read = (f) => { try { return fs.readFileSync(path.join(LOGS, f), 'utf8').trim(); } catch { return ''; } };
if (require.main === module) {
  const r = decide(Date.now(), read('last-slot.txt'), Date.parse(read('last-stock.txt')) || 0);
  console.log(`mode=${r.mode}\nslot=${r.slot}`);
}
module.exports = { decide };
