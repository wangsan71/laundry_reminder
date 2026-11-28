import { Hono } from "hono";
import type { Env } from "./env.js";
import { authRoutes } from "./routes/auth.js";
import { userRoutes } from "./routes/user.js";
import { publicRoutes } from "./routes/public.js";
import { adminRoutes } from "./routes/admin.js";
import { now, utcDate } from "./util.js";

export function createApp(env: Env): Hono {
  const app = new Hono();
  const db = env.DB;

  app.get("/healthz", (c) => c.json({ ok: true, runtime: env.RUNTIME }));

  // Local quota counter (Node only — on Workers use the CF dashboard instead,
  // a per-request write would eat the D1 free write quota).
  if (env.RUNTIME === "node") {
    app.use("/api/*", async (c, next) => {
      await next();
      db.run(
        `INSERT INTO stats_daily (date, api_requests, push_sent, push_failed, push_cleaned, reminder_created, qr_trigger)
         VALUES (?, 1, 0, 0, 0, 0, 0)
         ON CONFLICT (date) DO UPDATE SET api_requests = api_requests + 1`,
        [utcDate(now())],
      ).catch(() => {});
    });
  }

  app.route("/api/auth", authRoutes(db, env));
  app.route("/api", userRoutes(db, env));
  app.route("/api", publicRoutes(db, env));
  app.route("/api/admin", adminRoutes(db, env));

  app.notFound((c) => {
    if (c.req.path.startsWith("/api/")) return c.json({ error: "not_found" }, 404);
    return c.text("not found", 404);
  });

  app.onError((err, c) => {
    console.error("[app]", err);
    return c.json({ error: "internal" }, 500);
  });

  return app;
}
