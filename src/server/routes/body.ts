import type { Context } from "hono";

/** Parse a JSON body leniently; returns {} on missing/invalid body. */
export async function jsonBody<T>(c: Context): Promise<Partial<T>> {
  try {
    const v = await c.req.json();
    return (typeof v === "object" && v !== null ? v : {}) as Partial<T>;
  } catch {
    return {};
  }
}
