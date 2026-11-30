# ROADMAP

尚未实作的计划。每条记录**为什么做**、**怎么做**、以及**已经踩过的坑**，避免未来重新调查一遍。

---

## 清理长期不活跃的账号

**状态**：仅计划，未实作。

### 为什么做

`register_total_limit` 统计的是 **全部** 用户，不只是活跃用户（`src/server/routes/auth.ts:39-42`）。注册用户只增不减，总人数上限会被早已离开的人占满，导致新用户无法注册。清理闲置账号可以直接释放注册名额。

### 判定依据：必须新增 `users.last_active_at`

当前 schema **没有任何活动时间戳**：`users` 只有 `created_at`，且 session 校验是纯 `SELECT`，不写任何数据（`src/server/auth.ts:98-109`）。所以「闲置」目前无数据可判。

方案：

1. 新增 migration `0008`：`ALTER TABLE users ADD COLUMN last_active_at INTEGER`。
2. backfill 取 `MAX(reminder_events.at, reminders.created_at, users.created_at)`——`0006` 已有在同一 migration 内做数据回填的先例。
3. 在既有 user guard（`src/server/routes/user.ts:41-46`）**节流写入**：只在距上次记录超过一定时间（例如 6 小时）才真正 `UPDATE`。
   - 节流是硬要求，不是优化。`src/server/app.ts:15-16` 已明文写下「每请求写库会吃掉 D1 免费写入额度」这个顾虑。

**为什么不用现有代理信号**：

| 候选 | 为什么不够 |
| --- | --- |
| `reminder_events.at` | `fired` 事件由**排程器**写入（`src/server/scheduler.ts:43,45`），不是本人操作。挂着一个重复提醒的僵尸账号会永远产生「活动」，永远删不掉——正是最想清掉的那一类。QR nudge 也由扫描者建立，同样不代表本人活跃。 |
| `sessions.created_at` | 只在登录/注册时写，登出即删（`auth.ts:131`）。30 天的有效 session 不留新痕迹，天天使用但不重新登录的人完全没有记录。 |
| `push_subscriptions.created_at` | 订阅 upsert（`routes/user.ts`）刻意不更新该字段，只反映订阅时刻。 |

### 处置流程：先停用，再删除

| 阶段 | 门槛 | 行为 |
| --- | --- | --- |
| 活跃 | — | 正常 |
| **dormant** | 12 个月无活动 | 标记为 `status = 'dormant'`，**不删数据** |
| 真删 | dormant 满 90 天 | 删除账号及其全部数据 |

- **12 个月**：这是宿舍洗衣场景，寒暑假与学期空档是常态，门槛太短会误删还活着的使用者。
- **90 天保留期**：停用阶段是最后一道网，90 天涵盖一整个学期，让「休学一学期回来」的人还能救回账号。合计 15 个月才不可逆。

### 关键陷阱：`dormant` 必须是独立状态，不能复用 `disabled`

`disabled` 已经被**管理员手动停用**占用，阻挡点有三处：

- `src/server/routes/auth.ts:69`（登录拒绝）
- `src/server/routes/user.ts:43`（API 401）
- `src/server/routes/public.ts:41,71`（QR 扫描拒绝）

而 dormant 的设计要求是「登录即自动复活」（见上表）。如果直接复用 `disabled`，复活逻辑会把管理员**刻意封锁**的账号一起放回。必须新增第三个状态值，并在登录成功路径上只针对 dormant 做 `UPDATE ... SET status = 'active'`。

### 清扫任务落点

放在 `src/server/scheduler.ts:51-54` 的 housekeeping 区块（现有 session 过期清理与 rate limit 清理都在此）。注意：

- 该区块在**两个 runtime 上都是每分钟执行一次**（Workers Cron `* * * * *`；Node `setInterval` 默认 60_000ms）。naive 放进去等于每天跑 1440 次数据扫描，**必须自加日级节流**：用 `settings` 表存 `last_sweep_at`，参照 `src/server/util.ts:63-65` 的 `utcDayStart()`。
- 批量上限沿用 `LIMIT 50` 先例（`scheduler.ts:28`）。
- 并发安全沿用现有的乐观锁 claim 模式（`scheduler.ts:38-42`，`tests/core.test.ts:177-197` 有对应测试）。
- 删除路径直接复用 `src/server/routes/admin.ts:136-142`，FK 已 `ON DELETE CASCADE` 到 `push_subscriptions` / `reminders` / `reminder_events` / `sessions` / `password_resets` 五张表。

### 已知残留与配套改动

- **`rate_limits` 的 `qr-win:<public_id>` 行没有外键**，删账号不会连带清除。它们靠 24 小时清扫自然过期（`src/server/services/ratelimit.ts:72-74`），期间是悬空数据，可接受。
- **`stats_daily` 是历史聚合，不回冲**：删账号不会让历史统计变小。
- **admin UI 缺口**：`GET /api/admin/users`（`routes/admin.ts:110-112`）目前没有 last-active 栏，实作时要一并补上，否则管理员无法预判谁会被清掉。
- **D1 的外键强制**：Node 侧显式 `pragma("foreign_keys = ON")`（`src/server/db/sqlite.ts:11`），但 D1 adapter 没有下这个 pragma，依赖 D1 默认行为。批量删除前应先确认 D1 上 cascade 真的生效。

### 没有事前通知渠道

本应用已移除 email（不再提供任何自动发信）。这意味着**无法在清理前警告使用者**，「门槛保守 + 登录即复活」是唯一的误删补救手段。未来若重新引入任何通知渠道，应在此处补上到期前提醒。

---

## 已移除的能力（勿回退）

### 自助密码重置与 email 基础设施

曾经：使用者按「忘记密码」→ `POST /api/auth/forgot` → 产生 30 分钟 token → 阿里云 DirectMail 寄出链接。

现在：`forgot` 路由、`renderForgot` 页、`services/email.ts`、5 个 `DIRECTMAIL_*` 环境变量全部移除。密码重置改由管理员在 admin 面板核发、线下交付，两种形式：

- **设密码**（`POST /api/admin/users/:id/set-password`）：管理员直接写入新密码。
- **生成链接**（`POST /api/admin/users/:id/reset-link`）：一次性链接，**24 小时**有效，沿用既有 `password_resets` 表与 `#/reset` 消费流程。

`password_resets` 表与 `users.email` 栏位都**保留在 schema 中**（没有写 migration 删除它们），但 email 栏位已停止读写，仅 admin 面板仍显示历史值。

**不要重新加回自助重置**：它需要维护 SMTP 凭据、送达率、以及针对公开端点的枚举与滥用防护，而收益只有「使用者不必找人」。救援路径已经存在，只是改为人工触发。