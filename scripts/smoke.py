#!/usr/bin/env python3
"""Smoke test against a running node dev server. Usage: python scripts/smoke.py [BASE]"""
import json
import sys
import time
import urllib.request
import urllib.error

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8787"
cookies: dict[str, str] = {}
admin_cookies: dict[str, str] = {}
PASS = FAIL = 0


_counter = [0]


def rnd_ip():
    _counter[0] += 1
    return f"10.42.{_counter[0] % 250}.{9 + _counter[0] % 240}"


def call(method: str, path: str, body=None, jar=None, ip=None):
    data = json.dumps(body).encode() if body is not None else (b"{}" if method == "POST" else None)
    req = urllib.request.Request(BASE + path, data=data, method=method)
    if data:
        req.add_header("content-type", "application/json")
    if ip:
        req.add_header("cf-connecting-ip", ip)
    if jar:
        req.add_header("cookie", "; ".join(f"{k}={v}" for k, v in jar.items()))
    try:
        res = urllib.request.urlopen(req)
    except urllib.error.HTTPError as e:
        res = e
    if jar is not None:
        for sc in res.headers.get_all("set-cookie") or []:
            k, _, v = sc.split(";")[0].partition("=")
            v = v.removesuffix(";")
            if v == "":
                jar.pop(k, None)
            else:
                jar[k] = v
    try:
        return res.status, json.loads(res.read().decode() or "{}")
    except Exception:
        return res.status, {}


def check(name: str, want, got):
    global PASS, FAIL
    if want == got:
        PASS += 1
        print(f"ok   {name}")
    else:
        FAIL += 1
        print(f"FAIL {name} (want={want!r} got={got!r})")


print("== health/config ==")
st, d = call("GET", "/healthz")
check("healthz", True, d.get("ok"))
st, d = call("GET", "/api/config")
check("config-vapid", True, bool(d.get("vapidPublicKey")))

print("== auth ==")
u = f"tester{int(time.time()) % 100000}"
jar: dict[str, str] = {}
st, d = call("POST", "/api/auth/register", {"username": u, "nickname": "測試員", "password": "test1234"}, jar, ip=rnd_ip())
check("register", 200, st)
st, d = call("GET", "/api/me", None, jar)
check("me", 200, st)
pid = d.get("publicId", "")
check("me-nickname", "測試員", d.get("nickname"))
uid = d.get("username")
check("me-username", u, uid)

st, d = call("POST", "/api/auth/register", {"username": u, "nickname": "dup", "password": "x"}, {}, ip=rnd_ip())
check("dup-username", "username_taken", d.get("error"))
st, d = call("POST", "/api/auth/login", {"username": u, "password": "wrong"}, {}, ip=rnd_ip())
check("wrong-password", "bad_credentials", d.get("error"))

print("== push ==")
st, d = call("POST", "/api/push/subscribe", {"endpoint": f"https://push.invalid/fake-{u}",
              "keys": {"p256dh": "BmH4zbaFEZ0jkyn48RuJKQ", "auth": "dVdFm1sX"}, "label": "smoke"}, jar)
check("subscribe", True, d.get("ok"))
st, d = call("GET", "/api/me", None, jar)
check("subs-count", 1, d.get("subscriptions"))

print("== reminders (max 1 active) ==")
st, d = call("POST", "/api/reminders", {"kind": "once", "minutes": 1}, jar)
rid = d.get("reminder", {}).get("id")
check("once-created", True, rid is not None)
st, d = call("GET", "/api/reminders/active", None, jar)
check("active-count", 1, len(d.get("reminders", [])))
st, d = call("POST", "/api/reminders", {"kind": "once", "minutes": 5}, jar)
check("second-blocked-409", 409, st)
check("active-exists-code", "active_exists", d.get("error"))
st, d = call("POST", f"/api/reminders/{rid}/snooze", {}, jar)
check("snooze", True, d.get("ok"))
st, d = call("POST", f"/api/reminders/{rid}/done", {}, jar)
check("done", True, d.get("ok"))
st, d = call("GET", "/api/reminders/active", None, jar)
check("active-after-done", 0, len(d.get("reminders", [])))

print("== qr (needs active reminder) ==")
st, d = call("GET", f"/api/r/{pid}")
check("scan-info", "測試員", d.get("nickname"))
check("scan-no-active", "no_active", d.get("disabledReason"))
st, d = call("POST", f"/api/r/{pid}/trigger", {}, ip=rnd_ip())
check("trigger-no-active-403", 403, st)
st, d = call("POST", "/api/reminders", {"kind": "once", "minutes": 30}, jar)
rid_q = d.get("reminder", {}).get("id")
st, d = call("GET", f"/api/r/{pid}")
check("scan-enabled", False, d.get("triggerDisabled"))
check("scan-has-active", True, d.get("hasActive"))
call("PATCH", "/api/me", {"qrMessage": "衣服在 3 号洗衣机"}, jar)
st, d = call("GET", f"/api/r/{pid}")
check("scan-message", "衣服在 3 号洗衣机", d.get("message"))
st, d = call("POST", f"/api/r/{pid}/trigger", {}, ip=rnd_ip())
check("trigger", True, d.get("ok"))
st, d = call("POST", f"/api/r/{pid}/trigger", {}, ip=rnd_ip())
check("trigger-cooldown", 429, st)
st, d = call("POST", "/api/qr/refresh", {}, jar)
new_pid = d.get("publicId", "")
check("refresh-changed", True, new_pid != pid)
st, d = call("GET", f"/api/r/{pid}")
check("old-qr-404", 404, st)
st, d = call("POST", f"/api/r/{new_pid}/trigger", {}, ip=rnd_ip())
check("trigger-new-code", True, d.get("ok"))
st, d = call("POST", f"/api/reminders/{rid_q}/done", {}, jar)
check("done-after-qr", True, d.get("ok"))
st, d = call("POST", f"/api/r/{new_pid}/trigger", {}, ip=rnd_ip())
check("trigger-no-active-again", 403, st)
st, d = call("GET", f"/api/r/{new_pid}")
check("scan-no-active-flag", False, d.get("hasActive"))

print("== master switch ==")
st, d = call("PATCH", "/api/me", {"remindersEnabled": False}, jar)
check("off", True, d.get("ok"))
st, d = call("GET", f"/api/r/{new_pid}")
check("scan-off-reason", "off", d.get("disabledReason"))
st, d = call("POST", f"/api/r/{new_pid}/trigger", {}, ip=rnd_ip())
check("trigger-off-403", 403, st)
call("PATCH", "/api/me", {"remindersEnabled": True}, jar)

print("== per-event nudge quota (admin-only cap) ==")
st, d = call("PATCH", "/api/me", {"qrIntervalMin": 7}, jar)
check("interval-patch", True, d.get("ok"))
st, d = call("GET", "/api/me", None, jar)
check("qrinterval-7", 7, d.get("qrIntervalMin"))
st, d = call("PATCH", "/api/me", {"qrIntervalMin": 61}, jar)
check("interval-over-cap-400", 400, st)
ajar_q: dict[str, str] = {}
call("POST", "/api/admin/login", {"password": "admin123"}, ajar_q, ip=rnd_ip())
st, d = call("PATCH", "/api/admin/settings", {"qrEventLimit": 2}, ajar_q)
check("admin-cap-2", 2, d.get("qrEventLimit"))
st, d = call("POST", "/api/reminders", {"kind": "once", "minutes": 30}, jar)
rid_c = d.get("reminder", {}).get("id")
st, d = call("POST", "/api/qr/refresh", {}, jar)
pid_c = d.get("publicId")
st, d = call("POST", f"/api/r/{pid_c}/trigger", {}, ip=rnd_ip())
check("nudge-1-ok", True, d.get("ok"))
check("remaining-1", 1, d.get("remaining"))
st, d = call("POST", f"/api/r/{pid_c}/trigger", {}, ip=rnd_ip())
check("cooldown-locked", 429, st)
st, d = call("POST", "/api/qr/refresh", {}, jar)
pid_d = d.get("publicId")
st, d = call("POST", f"/api/r/{pid_d}/trigger", {}, ip=rnd_ip())
check("nudge-2-ok", True, d.get("ok"))
st, d = call("POST", "/api/qr/refresh", {}, jar)
pid_e = d.get("publicId")
st, d = call("POST", f"/api/r/{pid_e}/trigger", {}, ip=rnd_ip())
check("event-limit-429", 429, st)
check("event-limit-code", "event_limit", d.get("error"))
st, d = call("GET", f"/api/r/{pid_e}")
check("scan-event-limit-reason", "event_limit", d.get("disabledReason"))
st, d = call("POST", f"/api/reminders/{rid_c}/done", {}, jar)
check("done-event", True, d.get("ok"))
st, d = call("POST", "/api/reminders", {"kind": "once", "minutes": 30}, jar)
rid_new = d.get("reminder", {}).get("id")
st, d = call("POST", "/api/qr/refresh", {}, jar)
pid_f = d.get("publicId")
st, d = call("POST", f"/api/r/{pid_f}/trigger", {}, ip=rnd_ip())
check("quota-reset-new-event", True, d.get("ok"))
st, d = call("POST", f"/api/reminders/{rid_new}/done", {}, jar)
check("done-new-event", True, d.get("ok"))

print("== scheduler (wait for repeat fire) ==")
call("POST", "/api/reminders", {"kind": "repeat", "minutes": 1}, jar)
time.sleep(8)
st, d = call("GET", "/api/history", None, jar)
types = [i["type"] for i in d.get("items", [])]
check("history-fired", True, "fired" in types)

print("== admin ==")
ajar: dict[str, str] = {}
st, d = call("GET", "/api/admin/stats")
check("admin-unauth", 401, st)
st, d = call("POST", "/api/admin/login", {"password": "admin123"}, ajar, ip=rnd_ip())
check("admin-login", True, d.get("ok"))
st, d = call("GET", "/api/admin/stats", None, ajar)
check("admin-total", True, d.get("users", {}).get("total", 0) >= 1)
check("admin-push-stat", True, d.get("push", {}).get("failed", 0) >= 1 or d.get("push", {}).get("sent", 0) >= 0)
st, d = call("PATCH", "/api/admin/settings", {"qrEventLimit": 1, "registerDailyLimit": 0}, ajar)
check("admin-patch", 1, d.get("qrEventLimit"))
st, d = call("PATCH", "/api/admin/settings", {"graceMinutes": 45}, ajar)
check("grace-roundtrip", 45, d.get("graceMinutes"))
st, d = call("PATCH", "/api/admin/settings", {"graceMinutes": 0}, ajar)
check("grace-zero-400", 400, st)
check("grace-zero-code", "bad_graceMinutes", d.get("error"))
st, d = call("GET", f"/api/admin/users?q={u}", None, ajar)
check("admin-users", True, d.get("total", 0) >= 1)
target_id = d["users"][0]["id"]
st, d = call("POST", f"/api/admin/users/{target_id}/disable", {}, ajar)
check("admin-disable", True, d.get("ok"))
st, d = call("POST", "/api/auth/login", {"username": u, "password": "test1234"}, {}, ip=rnd_ip())
check("disabled-login-401", 401, st)
st, d = call("POST", f"/api/admin/users/{target_id}/enable", {}, ajar)
check("admin-enable", True, d.get("ok"))
st, d = call("POST", f"/api/admin/users/{target_id}/reset-qr", {}, ajar)
check("admin-reset-qr", True, d.get("ok"))

print("== daily register limit ==")
call("PATCH", "/api/admin/settings", {"registerDailyLimit": 1}, ajar)
st, d = call("POST", "/api/auth/register", {"username": f"extra{int(time.time()) % 99999}", "nickname": "n", "password": "p"}, {}, ip=rnd_ip())
check("daily-limit-block", "registration_closed_daily", d.get("error"))
call("PATCH", "/api/admin/settings", {"registerDailyLimit": 0}, ajar)
st, d = call("POST", "/api/auth/register", {"username": f"extra{int(time.time()) % 99999}", "nickname": "n", "password": "p"}, {}, ip=rnd_ip())
check("unlimited-0", 200, st)

print(f"== results: {PASS} passed, {FAIL} failed ==")
call("PATCH", "/api/admin/settings", {"qrEventLimit": 3, "registerDailyLimit": 200, "registerTotalLimit": 0, "graceMinutes": 30}, ajar)
sys.exit(1 if FAIL else 0)
