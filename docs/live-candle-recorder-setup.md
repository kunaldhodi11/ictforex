# Flow Terminal live candle recorder

## What it does

- GitHub Actions runs the collector every five minutes on GitHub-hosted infrastructure. Your laptop, browser, and Flow Terminal page do not need to stay open.
- The collector requests 1-minute OHLC history for XAUUSD, NAS100, US30, USDJPY, EURUSD, and BTCUSD, then builds closed 5m/15m/1h/4h candles from those 1m bars.
- It stores completed 1-minute candles in the existing Firebase project `ict-forex`, under `marketCandles/{MARKET}/bars_{1m|5m|15m|1h|4h}/{UNIX_SECONDS}`.
- The first successful run stores only the latest completed candle, so it starts recording from activation time rather than importing an old archive. Later runs catch up from the last stored timestamp, using the provider's most recent 300 1-minute bars.
- The terminal reads historical candles directly from Firestore in read-only mode; live quotes and the ICT scanner remain on their existing provider flow.

## One-time account setup

1. In Firebase Console, create the default **Cloud Firestore** database in **Production mode** if it does not already exist. Choose a nearby supported location; the database location cannot be changed later.
2. Create a Firebase/Google Cloud service account for this recorder with only the **Cloud Datastore User** role (or the minimum Firestore data read/write permissions available in IAM). Generate a JSON key.
3. In the GitHub repository, open **Settings → Secrets and variables → Actions → New repository secret**. Name it exactly `FIREBASE_SERVICE_ACCOUNT_JSON` and paste the complete JSON key file contents as the secret value. Never commit the JSON key or paste it into chat.
4. Merge the recorder pull request to `main`. Then open **Actions → ICT Forex Live Candle Recorder → Run workflow** once to test the first collection. Scheduled runs then continue every five minutes.

## Firestore security rules

The rule added for the `bars_1m`, `bars_5m`, `bars_15m`, `bars_1h`, and `bars_4h` subcollections permits public reads of market candle data and denies all browser writes. The collector uses its server service account; Admin SDK writes do not depend on public client rules.

## Free-tier and reliability notes

- This avoids Cloud Run and does not require linking a Google Cloud billing account. GitHub documents standard hosted runner usage as free for public repositories.
- Firestore's current free quota is 20,000 document writes/day, 50,000 reads/day, and 1 GiB stored data. Six markets at one 1-minute candle per minute are about 8,640 new candle documents/day before chart reads.
- GitHub Actions schedules have a 5-minute minimum interval and can be delayed or dropped during platform load. This is a low-cost recorder, not a guaranteed real-time feed. Each run attempts to catch up using the latest 300 provider candles; outages longer than the provider's available lookback can leave gaps.
- The provider's availability, symbol aliases, API limits, and returned OHLC schema must be verified in a live workflow run before calling the recorder operational.
