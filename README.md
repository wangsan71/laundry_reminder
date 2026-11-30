# 取衣提醒 (Laundry Reminder)

一个极简的「提醒取衣服」PWA。添加到主屏幕即可当 App 用：锁屏也能收到通知；别人扫洗衣机上的二维码就能催促你收衣服。

A minimal laundry-pickup reminder PWA. Installable to the home screen (iOS 16.4+ / Android) with real background push notifications, plus public QR codes anyone can scan to nudge you.

## 功能

- **倒数提醒**：放衣服时设 30/45/60/90 分钟或自定义，到点推送一次；**同时最多 1 个进行中的提醒**，进行中「开始倒数」禁用，按「已取衣」完成后恢复
- **扫码催促**：专属二维码，任何人扫码按「提醒取衣」即推送一次（单发，不重复发送）
  - 前提：你有进行中的提醒；没有时扫码按钮禁用
  - **每次事件配额**：每个提醒事件内可被催促的次数由管理员统一设置（默认 3 次）；事件结束计数重置
  - **冷却间隔**：按下后锁定用户设置的间隔（1–60 分钟，从发送成功起算）；扫码页显示实时倒计时（分:秒），归零自动恢复可按，冷却中重新扫码也会显示剩余时间
  - **留言板**：用户留一句话（如「衣服在 3 号洗衣机」），扫码者在有进行中提醒时可见
- **真·关屏通知**：服务端 Web Push（VAPID / RFC 8291/8292），iPhone 加主屏幕后锁屏可达；未开通知时首页引导去设置
- **多设备同步**：一台设备确认取衣，所有设备停止
- **管理面板** `/admin`（PC 宽屏侧栏布局）：注册上限（每日/总量，0=无限）、每次事件催促上限、用户管理（停用/删除/重置二维码）、分类监控
- **开放注册**：账号+密码（强度提示条）、邮箱选填供找回密码（QQ/163/国际，阿里雲 DirectMail 发信）
- 简体中文 / English（默认简中）；Pacific Blue 主题；按钮按下态反馈与防连点

## 技术

- 前端：Vite + TypeScript（无框架）+ Service Worker + PWA manifest
- 后端：Hono，双运行时——Cloudflare Workers（D1 + Cron Triggers）或 Node.js 20+（SQLite + 内置定时器），共用核心与同一份 SQLite migrations
- 推送：`@block65/webcrypto-web-push`（aes128gcm + VAPID，Workers 兼容）
- 验证：Cloudflare Turnstile（可切换 hCaptcha / 关闭）；限流基于 SQLite 计数窗口
- 测试：Vitest（真实 SQLite）+ 端到端冒烟脚本

## 开发

```bash
npm ci
cp .env.example .env        # 填 VAPID/ADMIN_PASSWORD（npx tsx scripts/gen-vapid.ts 生成）
npx tsx src/node/entry.ts   # Node 运行时，http://localhost:8787
```

```bash
npm test                    # vitest 单元/集成
python3 scripts/smoke.py    # 对运行中的服务跑端到端冒烟（默认 http://localhost:8787）
npm run check               # tsc --noEmit
npm run build:assets        # 前端 + 图标 + Service Worker
```

界面语系固定为 **zh-CN（简体）+ en** 两套（`src/web/i18n.ts`）。所有新增/修改的用户可见字串必须同时更新两套字典（key 一致性有 `npm test` 保障），简体中文一律用字面简体，不做繁简转换。

## 部署

- Cloudflare 免费方案：见 [docs/DEPLOY.md](docs/DEPLOY.md)（含 workers.dev 快速试用模式）
- 个人 Linux 服务器（Docker Compose + Caddy）：见 [docs/DEPLOY-LINUX.md](docs/DEPLOY-LINUX.md)

更新部署后务必套用数据库迁移：

```bash
npx wrangler d1 migrations apply laundry-reminder --remote   # Cloudflare
# Node/Docker：启动时自动套用 migrations/
```

## 已知限制（中国大陆用户）

- iOS Web Push 依赖「添加到主屏幕」+ APNs，整体可用但偶发漏发（冷却/配额机制本身是缓解）
- 大陆 Android（无 Google 服务 / 国产浏览器）不支持 Web Push，App 自动降级为前台提醒模式
- Cloudflare 免费 `workers.dev` 域名在大陆不可达——正式使用务必绑定自购域名
- 白字按钮在 Pacific Blue 背景上对比约 2.6:1（设计取舍），强光下可读性有限

## License

MIT
