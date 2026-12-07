// Public read-only chart history client for the Flow Terminal.
// Firestore rules allow reads from market candle documents but deny all browser writes.
import { initializeApp, getApps, getApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import {
  getFirestore, collection, query, where, orderBy, limit, getDocs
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

try {
  const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
  const db = getFirestore(app);
  window.ICT_FIRESTORE_HISTORY = {
    async fetchOlder({ market, before, interval = "1m", limit: pageSize = 1000 }) {
      if (!/^(XAUUSD|NAS100|US30|USDJPY|EURUSD|BTCUSD)$/.test(String(market))) {
        throw new Error("Unsupported market history request.");
      }
      if (!/^(1m|5m|15m|1h|4h)$/.test(String(interval))) throw new Error("Unsupported timeframe history request.");
      const parent = collection(db, "marketCandles", market, "bars_" + interval);
      const q = query(
        parent,
        where("time", "<", Number(before)),
        orderBy("time", "desc"),
        limit(Math.min(1000, Math.max(1, Number(pageSize) || 1000)))
      );
      const snapshot = await getDocs(q);
      return snapshot.docs.map((doc) => {
        const row = doc.data();
        return {
          ts: Number(row.time),
          o: Number(row.open),
          h: Number(row.high),
          l: Number(row.low),
          c: Number(row.close)
        };
      }).reverse();
    }
  };
  window.dispatchEvent(new CustomEvent("ict-firestore-history-ready"));
} catch (error) {
  console.error("ICT Firestore history initialization failed:", error);
  window.ICT_FIRESTORE_HISTORY_ERROR = error && error.message ? error.message : String(error);
}
