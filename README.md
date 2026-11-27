# Signal Lab v1.0 — BTC + ETH 即時行情分析與 Telegram 雲端通知

**這個版本可啟動並已完成離線單元／整合測試，但尚未替使用者部署到其 Cloudflare / Telegram 帳戶。** 不存在能在完全沒有使用者 Bot 金鑰和雲端帳戶授權的情況下替其完成上線的方法。部署成功後，請依下方「驗收」確認真正的行情連線和 Telegram 收件。

## 功能

- BTCUSDT / ETHUSDT，15 分鐘、1 小時、4 小時，共六組公開 K 線分析。
- 僅使用**已收盤** K 線：RSI 由超買／超賣區回到正常區 + 反轉 K 線 + 觸及近期高低點範圍，才產生「候選」訊號。
- 顯示 RSI、EMA20、EMA50、ATR、參考進場／止損／止盈和風險試算；沒有自動下單。
- 手機網頁：前景每分鐘刷新；本機研究紀錄和匯出。
- 雲端 Worker：每 5 分鐘檢查六組，只在新收盤 K 線符合條件時發 Telegram，避免同一筆重複發送。
- 雲端公開只讀狀態 API：`/api/health`、`/api/status`。網頁可以查最近掃描狀態和最近通知。**不要在狀態頁公開任何私人資料。**
- 合約行情優先；合約來源連線不通時改用 Binance 現貨 K 線，並清楚標示來源。若全失敗，不會偽造行情或訊號。

## 最簡單的安裝方式（iPhone + GitHub Codespaces）

### A. 前端上線（GitHub Pages）

1. 在 GitHub 建立新 repository，例如 `signal-lab`。
2. 將本專案根目錄 `index.html` 上傳到 repo 根目錄。
3. 到 GitHub repo → **Settings → Pages** → **Deploy from a branch** → `main` / `(root)` → Save。
4. 使用 GitHub 提供的 `https://<使用者>.github.io/<repo>/` 網址用 iPhone 開啟。
5. 按「取得行情」和「掃描全部 6 組」，看是否顯示 Binance 合約或現貨備援來源、收盤時間和實際數字。若 API 遭區域／網路限制，頁面會顯示失敗，不會假造數字。

### B. Telegram Bot（只把金鑰設定在雲端）

1. Telegram 搜尋官方 **@BotFather** → `/newbot` 建立你的 Bot，取得 Token。
2. 進入你要接收通知的私人聊天室／群組，讓 Bot 擁有發訊權限；先向 Bot 發送 `/start`。
3. 取得 Chat ID：你可在瀏覽器開啟 `https://api.telegram.org/bot<你的 Token>/getUpdates`，先確保有新訊息，再從 JSON 中找 `chat.id`（群組 Chat ID 可能是負數）。**此包含 Token 的網址、回傳結果和 Token 都不可傳給他人或放到公開 Github。**

### C. 雲端 Worker（GitHub Codespaces 具備終端機，手機可以操作）

1. 進入 GitHub repo → **Code → Codespaces → Create codespace on main**。
2. 將 `cloudflare/` 子目錄也上傳到 repo（含 `worker.mjs` 和 `wrangler.toml`）。
3. 於 Codespaces 終端機安裝 Wrangler：`npm install -g wrangler`，再 `wrangler login`。授權登入你自己的 Cloudflare 帳戶。
4. `cd cloudflare`，使用 `wrangler kv namespace create SIGNAL_STATE`。將回傳的 KV namespace ID 填入 `wrangler.toml` 中 `REPLACE_WITH_YOUR_KV_NAMESPACE_ID`。
5. 在此目錄輸入 `wrangler secret put TELEGRAM_BOT_TOKEN`，按照指示貼上 Token；接著 `wrangler secret put TELEGRAM_CHAT_ID` 貼上 Chat ID。
6. 執行 `wrangler deploy`。複製 Worker 的 `https://...workers.dev` 網址。
7. 把這個 Worker 網址貼入前端「雲端監控狀態」，按「檢查雲端狀態」。**記得測試 Cron 觸發及成功通知**。

若 Cloudflare 目前的 Wrangler CLI 操作與上述有出入，以其 CLI 提示為準。`wrangler.toml` 預設 `*/5 * * * *`，即每 5 分鐘啟動掃描（執行時間可能有平台延遲）。這不是每 5 分鐘固定發訊號。

## 正式上線驗收（務必做）

- **程式基本驗證**：Codespaces 在專案根目錄執行 `node tests/test.mjs`，預期看到 `PASS`。
- **檢查 Worker**：在瀏覽器造訪 `https://<worker>/api/health`，確認 `telegramConfigured=true`、`kvConfigured=true`。
- **確認 Cron / 行情**：執行 `cd cloudflare && wrangler tail` 查看日誌，或在 Cloudflare Dashboard 的 Workers & Pages 查看執行紀錄；接著 `/api/status` 的 `lastScan.checked` 應為 6、`errors` 應為空陣列。若幣安行情無法取得，不能算部署成功。
- **Telegram 實際收件**：等下一筆自然符合條件的候選訊號（不保證何時會出現），確認訊息實際收到且 `/api/status` 有 `latestSignals`。程式測試時使用模擬 Bot 回覆，不代表已在你的 Telegram 收到真實訊息。
- **安全**：不要把 Token、Chat ID 或其他認證資訊放在 GitHub public repo 或前端 HTML。切勿使用可交易的交易所 API Key；此程式完全不需要交易權限。

## 訊號與交易風險

- RSI 穿越 70／30 只是形成候選條件，**沒有經過充分歷史或樣本外驗證，不可宣稱高勝率**。
- 進場價取訊號 K 線收盤價，不等於通知抵達時可成交的價格。通知延遲會大幅影響實際績效。
- 止損、止盈為模型參考值，不保證成交；未計手續費、資金費率、滑價，且重大消息可能讓技術訊號失效。
- 市場來源可能因所在地或 API 服務異常而中斷；Worker 不能保證全天候零中斷。
- 偵測到訊號時，若 Telegram 發送成功而 KV 儲存失敗，之後可能重複發送。Workers KV 的一致性也不適合用於金融執行級交易指令；本專案**僅作提醒，不作交易執行**。

## 檔案

- `index.html`：iPhone 可用的靜態分析前端與雲端狀態查詢。
- `cloudflare/worker.mjs`：雲端六組掃描、去重、通知、只讀狀態 API。
- `cloudflare/wrangler.toml`：部署設定與排程，需先填 Cloudflare KV ID。
- `tests/test.mjs`：使用假行情及假 Telegram 回覆測試訊號、重複通知、失敗情況和 API；不宣稱已通過真實網路測試。
