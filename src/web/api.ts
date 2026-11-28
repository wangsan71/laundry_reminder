async function req<T>(method: string, path: string, body?: unknown): Promise<{ ok: boolean; status: number; data: T }> {
  const res = await fetch(path, {
    method,
    credentials: "same-origin",
    headers: body !== undefined ? { "content-type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let data: T;
  try {
    data = await res.json();
  } catch {
    data = {} as T;
  }
  return { ok: res.ok, status: res.status, data };
}

export const api = {
  get: <T>(p: string) => req<T>("GET", p),
  post: <T>(p: string, b?: unknown) => req<T>("POST", p, b ?? {}),
  patch: <T>(p: string, b: unknown) => req<T>("PATCH", p, b),
  del: <T>(p: string, b?: unknown) => req<T>("DELETE", p, b ?? {}),
};

export interface ServerConfig {
  vapidPublicKey: string;
  captchaSitekey: string | null;
  defaults: { onceMin: number; repeatMin: number };
  minIntervalMin: number;
  qrEventMax: number;
}
