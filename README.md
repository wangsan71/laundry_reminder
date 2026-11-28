# 取衣提醒 (Laundry Reminder)

一个极简的「提醒取衣服」PWA。放到主屏幕即可当 App 用：锁屏也能收到通知；别人扫洗衣机上的二维码就能提醒你收衣服。

A minimal laundry-pickup reminder PWA. Installable to the home screen (iOS 16.4+ / Android) with real background push notifications, plus public QR codes anyone can scan to remind you.

## 功能

- **倒数提醒**：放衣服时设 45 分钟（可自定义），到点推送
- **间隔提醒**：每 N 分钟重复推送，直到按「已取衣」；可延后 10 分钟
- **扫码提醒**：专属二维码，任何人扫一下即推送提醒（每日上限 + 冷却 + 人机验证防滥用）
- **真·关屏通知**：服务端 Web Push（VAPID），iPhone 加主屏幕后锁屏可达
- **多设备同步**：一台设备确认取衣，所有设备停止
- **管理面板** `/admin`：注册上限（每日/总量，0=无限制）、用户管理、参数调整、分类监控
- 简体中文 / English（默认简中）

## 技术

- 前端：Vite + TypeScript（无框架）+ Service Worker + PWA manifest
- 后端：Hono，双运行时——Cloudflare Workers（D1 + Cron）或 Node.js 20（SQLite + 内置定时器）
- 推送：`@block65/webcrypto-web-push`（RFC 8291/8292，Workers 兼容）
- 验证：Cloudflare Turnstile（可切换/关闭）；限流基于 SQLite 计数窗口

## 开发

```bash
npm ci
cp .env.example .env        # 填 VAPID/ADMIN_PASSWORD（npx tsx scripts/gen-vapid.ts 生成）
npx tsx src/node/entry.ts   # Node 运行时，http://localhost:8787
```

```bash
npm test                    # vitest（真实 SQLite）
bash scripts/smoke.py       # 对运行中的服务跑端到端冒烟测试
npm run check               # tsc
```

## 部署

- Cloudflare 免费方案：见 [docs/DEPLOY.md](docs/DEPLOY.md)
- 个人 Linux 服务器（Docker Compose）：见 [docs/DEPLOY-LINUX.md](docs/DEPLOY-LINUX.md)

## 已知限制（中国大陆用户）

- iOS Web Push 依赖「添加到主屏幕」+ APNs，整体可用但偶发漏发（间隔提醒机制本身是缓解）
- 大陆 Android（无 Google 服务 / 国产浏览器）不支持 Web Push，App 自动降级为前台提醒模式
- Cloudflare 免费域名在大陆不可达——务必绑定自购域名

## License

MIT
