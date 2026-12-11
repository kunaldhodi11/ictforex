/**
 * ICT Forex candle recorder.
 * Scheduled by GitHub Actions every five minutes; it does not depend on a user's device.
 * Stores closed candles for all supported chart timeframes and backfills the provider's recent history.
 */
const admin = require("firebase-admin");

const API = "https://biquote.io/api";
const MARKETS = {
  XAUUSD: ["XAUUSD"],
  NAS100: ["USTEC", "US100", "NAS100", "NASDAQ100", "NDX100", "NQ100", "NAS100.cash"],
  US30: ["US30", "DJI30", "US30.cash"],
  USDJPY: ["USDJPY"],
  EURUSD: ["EURUSD"],
  BTCUSD: ["BTCUSD"]
};
const TIMEFRAMES = { "1m": 60, "5m": 300, "15m": 900, "1h": 3600, "4h": 14400 };
const HISTORY_LIMIT = 1000;
const FETCH_TIMEOUT_MS = 10000;

function log(message, data) {
  console.log(JSON.stringify({ at: new Date().toISOString(), message, ...(data || {}) }));
}

function isRetryableFirestoreError(error) {
  const code = String(error && (error.code || error.status || error.message) || "").toUpperCase();
  return code.includes("RESOURCE_EXHAUSTED") ||
    code.includes("UNAVAILABLE") ||
    code.includes("DEADLINE_EXCEEDED") ||
    code.includes("ABORTED") ||
    code.includes("INTERNAL");
}

async function withFirestoreRetry(label, operation, maxAttempts = 4) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      if (attempt >= maxAttempts || !isRetryableFirestoreError(error)) throw error;
      const delayMs = Math.min(15000, 1500 * (2 ** (attempt - 1)));
      log("Firestore request will retry", {
        label,
        attempt,
        maxAttempts,
        delayMs,
        code: error && error.code,
        error: error && error.message
      });
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

async function fetchJson(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, { cache: "no-store", signal: controller.signal });
    if (!response.ok) throw new Error("Provider HTTP " + response.status);
    return await response.json();
  } catch (error) {
    if (error.name === "AbortError") throw new Error("Market-data provider timed out after 10 seconds.");
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function toEpochSeconds(value) {
  if (typeof value === "number" && Number.isFinite(value)) return Math.floor(value > 1e12 ? value / 1000 : value);
  if (typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value.trim())) {
    const n = Number(value);
    return Math.floor(n > 1e12 ? n / 1000 : n);
  }
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? Math.floor(parsed / 1000) : NaN;
}

function normalizeBar(raw, nowSeconds, timeframeSeconds = 60) {
  if (!raw || typeof raw !== "object") return null;
  const time = toEpochSeconds(raw.openTime ?? raw.time ?? raw.timestamp ?? raw.date ?? raw.datetime);
  const open = Number(raw.open ?? raw.o);
  const high = Number(raw.high ?? raw.h);
  const low = Number(raw.low ?? raw.l);
  const close = Number(raw.close ?? raw.c);
  if (!Number.isFinite(time) || ![open, high, low, close].every(Number.isFinite)) return null;
  if (high < Math.max(open, close) || low > Math.min(open, close) || high < low) return null;
  const closed = typeof raw.isOpen === "boolean" ? !raw.isOpen : time + timeframeSeconds <= nowSeconds - 3;
  return closed ? { time, open, high, low, close } : null;
}

function aggregateBars(bars, seconds) {
  const buckets = new Map();
  for (const bar of bars) {
    const time = Math.floor(bar.time / seconds) * seconds;
    const item = buckets.get(time);
    if (!item) buckets.set(time, { time, open: bar.open, high: bar.high, low: bar.low, close: bar.close, lastMinute: bar.time });
    else {
      item.high = Math.max(item.high, bar.high);
      item.low = Math.min(item.low, bar.low);
      if (bar.time >= item.lastMinute) {
        item.close = bar.close;
        item.lastMinute = bar.time;
      }
    }
  }
  return Array.from(buckets.values()).sort((a, b) => a.time - b.time);
}

async function resolveSymbol(market, aliases, activeNames) {
  const activeMatch = aliases.find((name) => activeNames.has(name));
  if (activeMatch) return activeMatch;
  const probes = await Promise.allSettled(aliases.map(async (symbol) => {
    const quote = await fetchJson(API + "/" + encodeURIComponent(symbol));
    if (String(quote.symbol || "").toUpperCase() !== symbol || !Number.isFinite(Number(quote.mid))) {
      throw new Error("Invalid quote for " + symbol);
    }
    return symbol;
  }));
  const found = probes.find((result) => result.status === "fulfilled");
  if (found) return found.value;
  throw new Error("No live provider symbol available for " + market);
}

async function getActiveNames() {
  try {
    const payload = await fetchJson(API + "/active");
    const rows = Array.isArray(payload) ? payload : (payload.items || payload.symbols || []);
    return new Set(rows.map((row) => String(row.name || row.symbol || "").toUpperCase()));
  } catch (error) {
    log("Active-symbol list unavailable; probing configured aliases", { error: error.message });
    return new Set();
  }
}

async function getRecorderStartTime(db) {
  const ref = db.collection("marketRecorderMeta").doc("global");
  return withFirestoreRetry("recorder start-time transaction", () => db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (snapshot.exists && Number.isFinite(Number(snapshot.get("startedAt")))) {
      return Number(snapshot.get("startedAt"));
    }
    const startedAt = Math.floor(Date.now() / 1000);
    transaction.set(ref, {
      startedAt,
      project: "ict-forex",
      createdAt: admin.firestore.FieldValue.serverTimestamp()
    });
    return startedAt;
  }));
}

async function writeNewBars(db, market, symbol, timeframe, bars) {
  const seconds = TIMEFRAMES[timeframe];
  const collection = db.collection("marketCandles").doc(market).collection("bars_" + timeframe);
  const [latestSnapshot, earliestSnapshot] = await withFirestoreRetry(
    "read candle archive bounds for " + market,
    () => Promise.all([
      collection.orderBy("time", "desc").limit(1).get(),
      collection.orderBy("time", "asc").limit(1).get()
    ])
  );
  const latestStoredTime = latestSnapshot.empty ? null : Number(latestSnapshot.docs[0].get("time"));
  const earliestStoredTime = earliestSnapshot.empty ? null : Number(earliestSnapshot.docs[0].get("time"));

  // Seed provider history older than the archive, then append new candles.
  // Existing interior history remains untouched; document IDs make writes idempotent.
  const fresh = bars.filter((bar) =>
    (latestStoredTime === null ||
      bar.time > latestStoredTime ||
      (earliestStoredTime !== null && bar.time < earliestStoredTime)) &&
    (seconds === 60 || bar.lastMinute === undefined || bar.lastMinute + 60 >= bar.time + seconds)
  );
  if (!fresh.length) return 0;

  for (let offset = 0; offset < fresh.length; offset += 400) {
    const batch = db.batch();
    fresh.slice(offset, offset + 400).forEach((bar) => {
      batch.set(collection.doc(String(bar.time)), {
        market,
        symbol,
        timeframe,
        time: bar.time,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
        source: "biquote",
        recordedAt: admin.firestore.FieldValue.serverTimestamp()
      });
    });
    await withFirestoreRetry(
      "write " + fresh.slice(offset, offset + 400).length + " candles for " + market,
      () => batch.commit()
    );
  }
  return fresh.length;
}

async function recordMarket(db, market, aliases, activeNames, startedAt) {
  const symbol = await resolveSymbol(market, aliases, activeNames);
  const nowSeconds = Math.floor(Date.now() / 1000);
  const timeframe = "1m";
  const seconds = TIMEFRAMES[timeframe];
  const payload = await fetchJson(
    API + "/" + encodeURIComponent(symbol) + "/ohlc?interval=1m&limit=" + HISTORY_LIMIT
  );
  const rows = Array.isArray(payload) ? payload : (payload.bars || payload.data || payload.candles || []);
  if (!Array.isArray(rows) || !rows.length) {
    throw new Error("No 1m OHLC bars returned for " + market);
  }
  const bars = rows.map((row) => normalizeBar(row, nowSeconds, seconds))
    .filter(Boolean)
    .sort((a, b) => a.time - b.time);
  if (!bars.length) throw new Error("No completed 1m candles returned for " + market);

  // Store only canonical 1m candles. The browser derives 5m/15m/1h/4h
  // from this collection, avoiding five duplicate Firestore write streams.
  const written = await writeNewBars(db, market, symbol, timeframe, bars);
  const saved = { "1m": written, "5m": "derived from 1m", "15m": "derived from 1m", "1h": "derived from 1m", "4h": "derived from 1m" };
  log("Market recorder result", { market, symbol, saved });
  return saved;
}

async function main() {
  const rawCredentials = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!rawCredentials) throw new Error("Missing FIREBASE_SERVICE_ACCOUNT_JSON GitHub Actions secret.");
  const serviceAccount = JSON.parse(rawCredentials);
  const projectId = process.env.FIREBASE_PROJECT_ID || serviceAccount.project_id;
  if (!projectId) throw new Error("Firebase project ID is missing.");

  admin.initializeApp({ credential: admin.credential.cert(serviceAccount), projectId });
  const db = admin.firestore();
  const startedAt = await getRecorderStartTime(db);
  const activeNames = await getActiveNames();
  const entries = Object.entries(MARKETS);
  const results = await Promise.allSettled(
    entries.map(([market, aliases]) => recordMarket(db, market, aliases, activeNames, startedAt))
  );

  const summary = {};
  let failures = 0;
  results.forEach((result, index) => {
    const market = entries[index][0];
    if (result.status === "fulfilled") summary[market] = result.value;
    else {
      failures += 1;
      summary[market] = { error: result.reason && result.reason.message ? result.reason.message : String(result.reason) };
      log("Market recording failed", { market, error: summary[market].error });
    }
  });
  log("Recorder cycle finished", { projectId, startedAt, failures, summary });
  if (failures === entries.length) throw new Error("Recorder failed for every configured market.");
}

main().catch((error) => {
  console.error("RECORDER_FATAL:", error && error.stack ? error.stack : error);
  process.exitCode = 1;
});
