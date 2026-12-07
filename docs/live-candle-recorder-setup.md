# Flow Terminal live candle recorder

## What it does

- GitHub Actions runs the collector every five minutes. Your laptop, browser, and Flow Terminal page do not need to stay open.
- The collector requests recent 1-minute OHLC bars for XAUUSD, NAS100, US30, USDJPY, EURUSD, and BTCUSD.
- Firestore stores only completed 1-minute candles at `marketCandles/{MARKET}/bars_1m/{UNIX_SECONDS}`.
- The chart creates 5m, 15m, 1h, and 4h candles from the saved 1m data when older history is requested. This reduces Firestore writes and avoids storing duplicate timeframe candles.
- The first successful run starts recording from activation time; it does not import the provider's old archive. Later runs catch up from the latest saved timestamp, subject to the provider's 300-bar response window.
- The terminal reads history from Firestore in browser read-only mode. Live quotes and the ICT scanner continue using their existing provider flow.

## Important timing and limits

- GitHub Actions scheduled workflows have a five-minute minimum interval and can start late. This is not a guaranteed one-minute real-time feed.
- Each run can recover only the most recent 300 one-minute bars returned by the provider. A longer provider outage may leave a gap.
- Firestore free-tier reads and writes still have daily limits. Browsing long 4h history may require more reads because those bars are aggregated from 1m records.
- The scanner's multi-timeframe historical lookback is a separate follow-up; this change adds chart history only.

## One-time account setup

1. Open the Firestore page for project `ict-forex`: https://console.firebase.google.com/project/ict-forex/firestore
2. Confirm that a Firestore database exists. If creating one, choose the location carefully because it cannot be changed later.
3. Create a service account with the minimum Firestore write permission needed by the recorder, and download its JSON key.
4. In GitHub repository Settings → Secrets and variables → Actions, create the repository secret `FIREBASE_SERVICE_ACCOUNT_JSON`. Paste the JSON file contents into GitHub's secret field. Never commit the key or send it in chat.
5. Publish the repository's `firestore.rules` rules to the Firebase project. Browser clients should have read-only access to `marketCandles/{market}/bars_1m`; browser writes remain denied.
6. Only after the code is reviewed and merged into `main`, run the workflow manually from GitHub Actions and inspect its logs and Firestore documents.

## Security

The browser Firebase configuration is public client configuration, not an admin credential. The recorder uses the service-account JSON only as a GitHub Actions secret. Firebase Admin SDK writes bypass Firestore client rules; browser writes are explicitly denied for market candle history.
