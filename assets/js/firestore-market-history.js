// Public read-only chart history client for the Flow Terminal.
// Only canonical 1m candles are stored. Higher timeframes are built from those bars.
import { initializeApp, getApps, getApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import {
  getFirestore, collection, query, where, orderBy, limit, getDocs, startAfter
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyCqdOgOd2wqDjh-2AL8_zRb41zIOHYu7lU",
  authDomain: "ict-forex.firebaseapp.com",
  projectId: "ict-forex",
  storageBucket: "ict-forex.firebasestorage.app",
  messagingSenderId: "10739160076",
  appId: "1:10739160076:web:0560474e8cf4a43254ca29",
  measurementId: "G-32WBMZK9DW"
};

const TIMEFRAME_SECONDS = { "1m": 60, "5m": 300, "15m": 900, "1h": 3600, "4h": 14400 };
const TRADE_MARKETS = ["XAUUSD", "NAS100", "US30", "USDJPY", "EURUSD", "BTCUSD"];
const tradeHistoryCursors = new Map();
const tradeHistoryExhausted = new Set();

function aggregateBars(rows, seconds) {
  if (seconds === 60) return rows;
  const buckets = new Map();
  for (const bar of rows) {
    const time = Math.floor(bar.ts / seconds) * seconds;
    let bucket = buckets.get(time);
    if (!bucket) {
      bucket = { time, open: bar.o, high: bar.h, low: bar.l, close: bar.c, lastMinute: bar.ts };
      buckets.set(time, bucket);
    } else {
      bucket.high = Math.max(bucket.high, bar.h);
      bucket.low = Math.min(bucket.low, bar.l);
      if (bar.ts >= bucket.lastMinute) {
        bucket.close = bar.c;
        bucket.lastMinute = bar.ts;
      }
    }
  }
  return Array.from(buckets.values())
    .filter(bar => bar.lastMinute + 60 >= bar.time + seconds)
    .sort((a, b) => a.time - b.time)
    .map(({ time, open, high, low, close }) => ({ ts: time, o: open, h: high, l: low, c: close }));
}

try {
  const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
  const db = getFirestore(app);
  window.ICT_FIRESTORE_HISTORY = {
    async fetchOlder({ market, before, interval = "1m", limit: pageSize = 1000 }) {
      if (!/^(XAUUSD|NAS100|US30|USDJPY|EURUSD|BTCUSD)$/.test(String(market))) {
        throw new Error("Unsupported market history request.");
      }
      if (!Object.prototype.hasOwnProperty.call(TIMEFRAME_SECONDS, interval)) {
        throw new Error("Unsupported timeframe history request.");
      }
      const seconds = TIMEFRAME_SECONDS[interval];
      const minuteParent = collection(db, "marketCandles", market, "bars_1m");
      const rawLimit = interval === "1m"
        ? Math.min(10000, Math.max(100, Number(pageSize) || 1000))
        : Math.min(10000, Math.max(1000, Number(pageSize) * (seconds / 60)));
      const q = query(
        minuteParent,
        where("time", "<", Number(before)),
        orderBy("time", "desc"),
        limit(rawLimit)
      );
      const snapshot = await getDocs(q);
      const minuteRows = snapshot.docs.map(doc => {
        const row = doc.data();
        return { ts: Number(row.time), o: Number(row.open), h: Number(row.high), l: Number(row.low), c: Number(row.close) };
      }).reverse();
      return interval === "1m" ? minuteRows : aggregateBars(minuteRows, seconds);
    },
    async fetchTradeHistory({ market = "ALL", limit: pageSize = 100, reset = false } = {}) {
      const markets = market === "ALL" ? TRADE_MARKETS : [String(market)];
      if (!markets.every(name => TRADE_MARKETS.includes(name))) throw new Error("Unsupported paper-trade market.");
      if (reset) markets.forEach(name => { tradeHistoryCursors.delete(name); tradeHistoryExhausted.delete(name); });
      const perMarketLimit = Math.min(200, Math.max(1, Number(pageSize) || 100));
      const batches = await Promise.all(markets.map(async name => {
        if (tradeHistoryExhausted.has(name)) return [];
        const tradeCollection = collection(db, "paperTrades", name, "trades");
        const cursor = tradeHistoryCursors.get(name);
        const constraints = [orderBy("createdAt", "desc"), ...(cursor ? [startAfter(cursor)] : []), limit(perMarketLimit)];
        const snapshot = await getDocs(query(tradeCollection, ...constraints));
        if (snapshot.empty || snapshot.size < perMarketLimit) tradeHistoryExhausted.add(name);
        if (!snapshot.empty) tradeHistoryCursors.set(name, snapshot.docs[snapshot.docs.length - 1]);
        return snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      }));
      return batches.flat().sort((a, b) => (Date.parse(b.setupTime || "") || 0) - (Date.parse(a.setupTime || "") || 0));
    },
    hasMoreTradeHistory() { return TRADE_MARKETS.some(name => !tradeHistoryExhausted.has(name)); },
    async fetchRecent({ market, interval = "1m", limit: pageSize = 1000 }) {
      if (!/^(XAUUSD|NAS100|US30|USDJPY|EURUSD|BTCUSD)$/.test(String(market))) {
        throw new Error("Unsupported market history request.");
      }
      if (!Object.prototype.hasOwnProperty.call(TIMEFRAME_SECONDS, interval)) {
        throw new Error("Unsupported timeframe history request.");
      }
      const seconds = TIMEFRAME_SECONDS[interval];
      const minuteParent = collection(db, "marketCandles", market, "bars_1m");
      // Firestore caps a single query page at 10,000 documents. Page older
      // minute candles when a higher-timeframe request needs more than one page.
      const rawLimit = interval === "1m"
        ? Math.min(10000, Math.max(100, Number(pageSize) || 1000))
        : Math.min(30000, Math.max(1000, Number(pageSize) * (seconds / 60)));
      const minuteDocs = [];
      let cursor = null;
      while (minuteDocs.length < rawLimit) {
        const remaining = rawLimit - minuteDocs.length;
        const constraints = [orderBy("time", "desc"), limit(Math.min(10000, remaining))];
        const q = query(minuteParent, ...(cursor ? [startAfter(cursor), ...constraints] : constraints));
        const snapshot = await getDocs(q);
        if (snapshot.empty) break;
        minuteDocs.push(...snapshot.docs);
        cursor = snapshot.docs[snapshot.docs.length - 1];
        if (snapshot.size < Math.min(10000, remaining)) break;
      }
      const minuteRows = minuteDocs.map(doc => {
        const row = doc.data();
        return { ts: Number(row.time), o: Number(row.open), h: Number(row.high), l: Number(row.low), c: Number(row.close) };
      }).reverse();
      return interval === "1m" ? minuteRows : aggregateBars(minuteRows, seconds);
    }
  };
  window.dispatchEvent(new CustomEvent("ict-firestore-history-ready"));
} catch (error) {
  console.error("ICT Firestore history initialization failed:", error);
  window.ICT_FIRESTORE_HISTORY_ERROR = error && error.message ? error.message : String(error);
}
