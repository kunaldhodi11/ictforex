/**
 * ICT Forex live 1-minute candle recorder.
 * Runs from GitHub Actions on a 5-minute schedule; the laptop/browser is not involved.
 * Stores only closed candles in Firestore and catches up from the latest stored timestamp.
 */
const admin = require("firebase-admin");

const API = "https://biquote.io/api";
const POLL_MARKETS = {
  XAUUSD: ["XAUUSD"],
  NAS100: ["USTEC", "US100", "NAS100", "NASDAQ100", "NDX100", "NQ100", "NAS100.cash"],
  US30: ["US30", "DJI30", "DOW30", "US30.cash"],
  USDJPY: ["USDJPY"],
  EURUSD: ["EURUSD"],
  BTCUSD: ["BTCUSD"]
};
const INTERVAL_SECONDS = 60;
const HISTORY_LIMIT = 300;
const FETCH_TIMEOUT_MS = 10000;

function log(message, data) {
  console.log(JSON.stringify({ at: new Date().toISOString(), message, ...(data || {}) }));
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
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.floor(value > 1e12 ? value / 1000 : value);
  }
  if (typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value.trim())) {
    const n = Number(value);
    return Math.floor(n > 1e12 ? n / 1000 : n);
  }
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? Math.floor(parsed / 1000) : NaN;
}

function normalizeBar(raw, nowSeconds) {
  if (!raw || typeof raw !== "object") return null;
  const time = toEpochSeconds(raw.openTime ?? raw.time ?? raw.timestamp ?? raw.date ?? raw.datetime);
  const open = Number(raw.open ?? raw.o);
  const high = Number(raw.high ?? raw.h);
  const low = Number(raw.low ?? raw.l);
  const close = Number(raw.close ?? raw.c);
  if (!Number.isFinite(time) || ![open, high, low, close].every(Number.isFinite)) return null;
  if (high < Math.max(open, close) || low > Math.min(open, close) || high < low) return null;
  // Prefer the provider's explicit closed/open marker. If absent, use candle time.
  const closed = typeof raw.isOpen === "boolean"
    ? !raw.isOpen
    : time + INTERVAL_SECONDS <= nowSeconds - 3;
  if (!closed) return null;
  return { time, open, high, low, close };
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
    log("Active-symbol list unavailable; will probe configured aliases", { error: error.message });
    return new Set();
  }
}

async function recordMarket(db, market, aliases, activeNames) {
  const symbol = await resolveSymbol(market, aliases, activeNames);
  const payload = await fetchJson(
    API + "/" + encodeURIComponent(symbol) + "/ohlc?interval=1m&limit=" + HISTORY_LIMIT
  );
  const rows = Array.isArray(payload) ? payload : (payload.bars || payload.data || payload.candles || []);
  if (!Array.isArray(rows) || !rows.length) throw new Error("No 1m OHLC bars returned for " + market);

  const bars = rows.map((row) => normalizeBar(row, Math.floor(Date.now() / 1000)))
    .filter(Boolean)
    .sort((a, b) => a.time - b.time);
  if (!bars.length) {
    log("No completed candles available", { market, symbol });
    return 0;
  }

  const collection = db.collection("marketCandles").doc(market).collection("bars");
  const latestSnapshot = await collection.orderBy("time", "desc").limit(1).get();
  const latestStoredTime = latestSnapshot.empty ? null : Number(latestSnapshot.docs[0].get("time"));

  // First run starts recording from now; it does not import the provider's old archive.
  // Later runs catch up any missing closed 1m bars still available in the provider's 300-bar window.
  const freshBars = latestStoredTime === null
    ? [bars[bars.length - 1]]
    : bars.filter((bar) => bar.time > latestStoredTime);

  if (!freshBars.length) {
    log("No new candles", { market, symbol, latestStoredTime });
    return 0;
  }

  for (let offset = 0; offset < freshBars.length; offset += 400) {
    const batch = db.batch();
    freshBars.slice(offset, offset + 400).forEach((bar) => {
      const ref = collection.doc(String(bar.time));
      batch.set(ref, {
        market,
        symbol,
        timeframe: "1m",
        time: bar.time,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
        source: "biquote",
        recordedAt: admin.firestore.FieldValue.serverTimestamp()
      });
    });
    await batch.commit();
  }

  log("Saved completed candles", {
    market,
    symbol,
    count: freshBars.length,
    firstTime: freshBars[0].time,
    lastTime: freshBars[freshBars.length - 1].time
  });
  return freshBars.length;
}

async function main() {
  const rawCredentials = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!rawCredentials) throw new Error("Missing FIREBASE_SERVICE_ACCOUNT_JSON GitHub Actions secret.");
  const serviceAccount = JSON.parse(rawCredentials);
  const projectId = process.env.FIREBASE_PROJECT_ID || serviceAccount.project_id;
  if (!projectId) throw new Error("Firebase project ID is missing from service account or environment.");

  admin.initializeApp({
    credential: admin.credential.cert(serviceAccount),
    projectId
  });
  const db = admin.firestore();
  const activeNames = await getActiveNames();
  const results = await Promise.allSettled(
    Object.entries(POLL_MARKETS).map(([market, aliases]) => recordMarket(db, market, aliases, activeNames))
  );

  const summary = {};
  let savedTotal = 0;
  let failed = 0;
  results.forEach((result, index) => {
    const market = Object.keys(POLL_MARKETS)[index];
    if (result.status === "fulfilled") {
      summary[market] = { saved: result.value };
      savedTotal += result.value;
    } else {
      summary[market] = { error: result.reason && result.reason.message ? result.reason.message : String(result.reason) };
      failed += 1;
      log("Market recording failed", { market, error: summary[market].error });
    }
  });
  log("Recorder cycle finished", { projectId, savedTotal, failed, summary });
  if (failed === Object.keys(POLL_MARKETS).length) {
    throw new Error("Recorder failed for every configured market.");
  }
}

main().catch((error) => {
  console.error("RECORDER_FATAL:", error && error.stack ? error.stack : error);
  process.exitCode = 1;
});
