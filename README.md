# 取衣提醒 (Laundry Reminder)

一个极简的「提醒取衣服」PWA。添加到主屏幕即可当 App 用：锁屏也能收到通知；别人扫洗衣机上的二维码就能催促你收衣服。

A minimal laundry-pickup reminder PWA. Installable to the home screen (iOS 16.4+ / Android) with real background push notifications, plus public QR codes anyone can scan to nudge you.

## 介绍

围绕一个洗衣事件的闭环：放衣服时设倒数 → 到点推送提醒 → 期间任何人扫 QR 催促 → 按「已取衣」结束。

- **倒数提醒**：30/45/60/90 分钟或自定义，到点推送一次；同时最多 1 个进行中的提醒，按「已取衣」完成后才能设新的
- **扫码催促**：专属二维码贴在洗衣机上，任何人扫码按「提醒取衣」即推送一次（单发，不重复发送）
  - 前提：你有进行中的提醒；没有时扫码按钮禁用
  - **每次事件配额**：可被催促的次数由管理员统一设置（默认 3 次）；事件结束计数重置
  - **冷却间隔**：用户可设 1–60 分钟，从发送成功起算；扫码页显示实时倒计时（分:秒），归零自动恢复可按，冷却中重新扫码也会显示剩余时间
  - **留言板**：留一句话（如「衣服在 3 号洗衣机」），扫码者在有进行中提醒时可见
- **真·关屏通知**：服务端 Web Push（VAPID / RFC 8291/8292），iPhone 加主屏幕后锁屏可达；未开通知时首页引导去设置
- **多设备同步**：一台设备确认取衣，所有设备停止
- **管理面板** `/admin`：注册上限（每日/总量）、每次事件催促上限、用户管理（停用/删除/重置二维码/重置密码）、分类监控
- 简体中文 / English（默认简中）；账号+密码注册（强度提示条），登录后可在设置页自行修改密码。忘记密码不提供自助找回，请联系管理员在后台重置

技术栈：Vite + TypeScript（无框架）+ Service Worker 前端；Hono 后端双运行时——Cloudflare Workers（D1 + Cron Triggers）或 Node.js 20+（SQLite），共用同一份 migrations；`@block65/webcrypto-web-push` 推送；Turnstile / hCaptcha 可切换；Vitest（真实 SQLite）+ 端到端冒烟测试。

## 使用

1. 注册账号，用手机浏览器打开站点，**添加到主屏幕**（iOS 需从主屏幕打开才能收到通知）。
2. 在设置页开启通知，用「发送测试通知」确认锁屏可达。
3. 放衣服时设倒数提醒；下载二维码打印贴在洗衣机上。
4. 别人扫码按「提醒取衣」，你立刻收到推送；冷却倒计时结束前无法重复催促。
5. 取完衣服按「已取衣」：提醒停止、催促配额重置、二维码暂时不可催。

### 已知限制（中国大陆用户）

- iOS Web Push 依赖「添加到主屏幕」+ APNs，整体可用但偶发漏发（冷却/配额机制本身是缓解）
- 大陆 Android（无 Google 服务 / 国产浏览器）不支持 Web Push，App 自动降级为前台提醒模式
- Cloudflare 免费 `workers.dev` 域名在大陆不可达——正式使用务必绑定自购域名
- 白字按钮在主题色背景上对比约 2.6:1（设计取舍），强光下可读性有限

## 个人部署

想部署到自己的服务器？参照部署文档：

- **Cloudflare 免费方案**（Workers + D1 + Cron）：[docs/DEPLOY.md](docs/DEPLOY.md)（含 workers.dev 快速试用模式）
- **个人 Linux 服务器**（Docker Compose + Caddy）：[docs/DEPLOY-LINUX.md](docs/DEPLOY-LINUX.md)

更新部署后务必套用数据库迁移：

```bash
npx wrangler d1 migrations apply laundry-reminder --remote   # Cloudflare
# Node/Docker：启动时自动套用 migrations/
```

本地开发：

```bash
npm ci
cp .env.example .env        # 填 VAPID/ADMIN_PASSWORD（npx tsx scripts/gen-vapid.ts 生成）
npx tsx src/node/entry.ts   # Node 运行时，http://localhost:8787
npm test                    # vitest 单元/集成；python3 scripts/smoke.py 端到端冒烟
npm run check               # tsc --noEmit
```

界面语系固定为 **zh-CN（简体）+ en** 两套（`src/web/i18n.ts`）。所有新增/修改的用户可见字串必须同时更新两套字典（key 一致性有 `npm test` 保障），简体中文一律用字面简体，不做繁简转换。

## License

MIT