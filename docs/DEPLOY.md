# 部署說明書 — Cloudflare 免費方案（目標一）

> 本文件供部署代理（如 Grok Bot）逐步執行。說明為繁中，命令為英文單行，可直接複製執行。
> 前置需求：Node.js ≥ 20、一個 Cloudflare 免費帳號（已加入瀏覽器或可收授權連結）。

## 兩種模式，先讀這裡

- **模式 A：快速試用（目前採用）**——不買域名，直接用免費 `*.workers.dev` 網址。
  執行第 0～7 節即可，**跳過第 8 節（綁域名）**。第 4 節 `APP_BASE_URL` 先留空，
  第一次 `npm run deploy:worker` 後 wrangler 會輸出實際網址
  `https://laundry-reminder.<你的子域>.workers.dev`，把它填入：
  `npx wrangler secret put APP_BASE_URL` 後再跑一次 `npm run deploy:worker`。
  第 5 節 Turnstile 試用期可先跳過（`CAPTCHA_PROVIDER` 填 `none`）。
  **注意：workers.dev 在中國大陸不可達**，試用請用海外網路/代理；正式給大陸使用者前必須切換模式 B。
- **模式 B：正式上線**——自備域名（Nameserver 指向 Cloudflare），完整執行第 0～9 節，
  Turnstile 與 DirectMail 建議都啟用。

## 0. 取得程式碼

```
git clone https://github.com/wangsan71/laundry_reminder.git
```
```
cd laundry_reminder
```

安裝依賴（本機若有 npm allow-scripts 限制，批准 better-sqlite3 / esbuild / workerd）：

```
npm ci
```
```
npm approve-scripts better-sqlite3 esbuild workerd
```

> 注意：部署到 Cloudflare 時 better-sqlite3 只在本機開發/測試用到；線上運行不需要它。

## 1. 登入 Cloudflare

```
npx wrangler login
```

會開啟瀏覽器授權頁，請帳號持有者點選 Allow。

## 2. 建立 D1 資料庫並填入 ID

```
npx wrangler d1 create laundry-reminder
```

輸出含 `"database_id": "<uuid>"`。把 `wrangler.jsonc` 中 `d1_databases[0].database_id` 的 `REPLACE_WITH_YOUR_D1_ID` 換成這個 uuid。

套用 schema：

```
npx wrangler d1 migrations apply laundry-reminder --remote
```

## 3. 產生 VAPID 推播金鑰

```
npx tsx scripts/gen-vapid.ts
```

輸出三行（VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY / VAPID_SUBJECT）。逐一存入 secrets（每條命令會等待貼上值）：

```
npx wrangler secret put VAPID_PUBLIC_KEY
```
```
npx wrangler secret put VAPID_PRIVATE_KEY
```
```
npx wrangler secret put VAPID_SUBJECT
```

## 4. 管理密碼與網站位址

```
npx wrangler secret put ADMIN_PASSWORD
```

`APP_BASE_URL` 填正式網址（含 https://、不含尾斜線），供推播點擊跳轉與重設郵件連結：

```
npx wrangler secret put APP_BASE_URL
```

## 5. Turnstile 機器人驗證（強烈建議，開放註冊必備）

於 Cloudflare Dashboard → Turnstile → Create widget（類型 Interactive，填入正式域名），取得 Site Key 與 Secret Key：

```
npx wrangler secret put TURNSTILE_SITE_KEY
```
```
npx wrangler secret put TURNSTILE_SECRET_KEY
```
```
npx wrangler secret put CAPTCHA_PROVIDER
```
（值填 `turnstile`。若暫不啟用可填 `none`，但註冊與掃碼將只靠頻率限制。）

## 6. 密碼重設郵件（選填，可之後補）

阿里雲 DirectMail（需實名認證）：開通服務 → 建立發信地址（如 noreply@mail.你的域名）→ 在 Cloudflare DNS 補齊 DM 要求的所有 SPF/DKIM/MX 記錄 → 建立 SMTP AccessKey。然後：

```
npx wrangler secret put DIRECTMAIL_ACCESS_KEY_ID
```
```
npx wrangler secret put DIRECTMAIL_ACCESS_KEY_SECRET
```
```
npx wrangler secret put DIRECTMAIL_ACCOUNT_NAME
```
```
npx wrangler secret put DIRECTMAIL_REGION_ID
```

未設定時，重設連結只印在 Worker log（`npx wrangler tail` 可見），不影響其他功能。

## 7. 建置並部署

```
npm run deploy:worker
```

## 8. 綁定自訂域名

```
npx wrangler versions upload
```
或直接在 Dashboard → Workers → laundry-reminder → Settings → Domains & Routes → Add Custom Domain，選你的域名（例如 `app.你的域名.com`）。加入後 Cloudflare 自動簽發 TLS 證書。

驗證 cron 已註冊：Dashboard → Workers → laundry-reminder → Settings → Triggers，應看到 `* * * * *`。

## 9. 煙霧測試清單（全部要過）

1. `curl https://你的域名/healthz` → `{"ok":true,"runtime":"worker"}`
2. 瀏覽器開 `https://你的域名/` → 註冊頁面可見（簡體中文）
3. 註冊一個帳號 → 進入首頁
4. iPhone：Safari 分享 → 添加到主畫面 → 從主畫面開啟 → 設定頁「開啟通知」→ 允許 → 「發送測試通知」→ 通知欄出現
5. 首頁設一個 1 分鐘倒數 → 鎖屏 → 約 1 分鐘後收到通知
6. 設定頁複製 QR 連結/二維碼 → 另一設備打開 → 按「提醒取衣」→ 手機收到推播；連續第二次按應顯示冷卻
7. `https://你的域名/#/admin` → 輸入 ADMIN_PASSWORD → 能進監控面板，可改註冊上限
8. 手機通知權限/訂閱失效情況下重開 App → 設定頁能重新開啟

## 疑難排解

- 註冊回報 429：IP 每日限 5 次屬預期。
- 推播收不到：`npx wrangler tail` 看 sent/failed；failed 多為訂閱過期（ITP 清除），讓使用者在設定頁重開通知即可。
- Turnstile 在大陸載入不出：屬已知風險；後端仍會擋頻。必要時改 CAPTCHA_PROVIDER=none 並依賴頻率限制。
