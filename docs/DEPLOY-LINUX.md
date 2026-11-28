# 部署說明書 — 個人 Linux 伺服器（目標二，Docker Compose）

> 適用：家里的 Linux 機器 / NAS / 內網伺服器。僅支援 Linux。部署代理（Grok Bot 等）照本文件逐步執行，說明繁中、命令英文。

## A. 部署前提檢查清單（先全部滿足再開始）

Web Push 硬性要求 **域名 + HTTPS**，純 IP 不行。家用環境需解決「公網可達」，三選一：

| 方案 | 條件 | 大陸速度 | 備註 |
| --- | --- | --- | --- |
| 1. 公網 IP + 端口轉發 + DDNS | 寬頻有公網 IPv4（打 10000 問運營商）、光貓改橋接或路由器開轉發 | 最快 | 家用 80/443 常被 ISP 封 → 對外端口用 8443（見 Caddyfile） |
| 2. Cloudflare Tunnel | 有 Cloudflare 帳號，裝 cloudflared | 同 CF 免費路線，偏慢 | 免公網 IP 免開埠；本專案 repo 的 DEPLOY.md（目標一）更適合這種玩法 |
| 3. frp 中轉 | 一台有公網 IP 的便宜 VPS | 看 VPS 線路 | 多一層維護 |

其餘前提：
- [ ] 一個域名（A 記錄指向你的公網 IP，或 DDNS 記錄）
- [ ] 域名託管在阿里雲 DNS（Caddy 用其 API 自動簽 TLS 證書，避開 80/443）→ 建立 AccessKey（僅 DNS 權限）
- [ ] 伺服器：Linux + Docker ≥ 24 + docker compose plugin v2
- [ ] （選）Turnstile 帳號做註冊驗證碼；（選）阿里雲 DirectMail 做重設郵件

## B. 部署步驟

1. 拉程式碼：

```
git clone https://github.com/wangsan71/laundry_reminder.git
```
```
cd laundry_reminder
```

2. 建立環境變數檔：

```
cp .env.example .env
```

編輯 `.env`：
- `VAPID_*` 三行：跑 `docker run --rm -v "$PWD:/w" -w /w node:20-alpine sh -c "npm install -g tsx@4 && tsx scripts/gen-vapid.ts"` 產生後貼入（或本機有 Node 20+ 時用 `npx tsx scripts/gen-vapid.ts`）
- `ADMIN_PASSWORD`：自行設定管理密碼
- `APP_BASE_URL=https://你的域名:8443`（端口按方案 1 的選擇填；443 可用就省略端口）
- `DB_PATH=/data/app.sqlite`（保持預設，容器內路徑）
- Captcha / DirectMail 段落選填留空

3. 編輯 `Caddyfile`：把 `app.example.com` 換成你的域名（端口與 APP_BASE_URL 一致）。若 443 可用，直接用檔案底部註解那段（自動 HTTPS）。

4. 給 caddy 注入 DNS 憑證（編輯 `docker-compose.yml` 的 caddy 服務，加入 environment）：

```yaml
    environment:
      - ALICLOUD_ACCESS_KEY=你的AccessKeyId
      - ALICLOUD_SECRET_KEY=你的AccessKeySecret
```

5. 建置並啟動：

```
docker compose up -d --build
```

6. 驗證：

```
curl -k https://你的域名:8443/healthz
```

應回 `{"ok":true,"runtime":"node"}`。接著跑與 DEPLOY.md 第 9 節相同的煙霧清單（註冊、開通知、鎖屏推播、QR、/admin）。

## C. 運作機制備註

- 排程：app 容器內每 5 秒（`SCHEDULER_INTERVAL_MS`，生產建議保持 60000=1 分鐘）掃一次到期提醒並發送——**不依賴系統 cron**。
- 資料：全部在 Docker volume `appdata`（SQLite 檔）。容器重啟/升級不丟資料。
- 註冊與頻率限制：後端自帶（rate_limits 表），Turnstile 留空時只靠頻率限制。

## D. 備份與升級

備份（把 SQLite 複製到主機）：

```
docker run --rm -v laundry_reminder_appdata:/from -v "$PWD:/to" alpine cp /from/app.sqlite /to/app.sqlite.bak
```

（volume 前綴依專案目錄名可能不同，用 `docker volume ls` 確認。停寫入時備份最穩。）

升級：

```
git pull
```
```
docker compose up -d --build
```

## E. 疑難排解

- Caddy 簽不到證書：檢查 ALICLOUD 權限、域名 A 記錄、`docker compose logs caddy`。
- iPhone 收不到通知：確認是從**主圖示**開啟的 standalone 模式、通知權限已給、`APP_BASE_URL` 端口與實際訪問端口一致。
- 大陆 Android 收不到：無 Google 服務裝置本就不支援 Chrome Web Push——App 會顯示降級提示，保持前台使用。
- 8443 不通：路由器端口轉發 + 運營商封埠確認（換端口再試）。
