/**
 * Public engagement API: views, likes and comments.
 *   GET  /api/engage?t=<target>             → { views, likes, liked, comments }
 *   POST /api/engage  { t, action: "view" | "like" | "unlike" | "comment", name?, body? }
 * target = "site" (the whole website) or a project id.
 * Each browser gets a random visitor id in an httpOnly cookie; it is used to count one
 * view per day, one like per visitor, and to slow down comment spam.
 */
import { cookies } from "next/headers";
import { randomUUID } from "node:crypto";
import { addComment, getEngagement, isValidTarget, recordView, setLike } from "@/lib/db";

export const dynamic = "force-dynamic";

const COOKIE = "dn_vid";
const json = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store" } });

async function visitorId(create: boolean) {
  const jar = await cookies();
  const v = jar.get(COOKIE)?.value;
  if (v && /^[\w-]{10,64}$/.test(v)) return v;
  if (!create) return null;
  const id = randomUUID();
  jar.set(COOKIE, id, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 60 * 60 * 24 * 365 * 2,
    path: "/",
  });
  return id;
}

/** Only accept writes sent from this website (not from other sites' forms/scripts). */
function sameOrigin(req: Request) {
  const origin = req.headers.get("origin");
  if (!origin) return true; // same-origin fetches from older browsers may omit it
  try {
    return new URL(origin).host === (req.headers.get("x-forwarded-host") ?? req.headers.get("host"));
  } catch {
    return false;
  }
}

const clean = (v: unknown, max: number) =>
  String(v ?? "")
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, "")
    .trim()
    .slice(0, max);

export async function GET(req: Request) {
  const t = new URL(req.url).searchParams.get("t") ?? "";
  try {
    if (!(await isValidTarget(t))) return json({ error: "Not found." }, 404);
    return json(await getEngagement(t, await visitorId(false)));
  } catch (e) {
    console.error("[engage] GET", (e as Error).message);
    return json({ error: "Unavailable right now." }, 503);
  }
}

export async function POST(req: Request) {
  if (!sameOrigin(req)) return json({ error: "Forbidden." }, 403);
  let input: Record<string, unknown>;
  try {
    input = await req.json();
  } catch {
    return json({ error: "Bad request." }, 400);
  }
  const t = clean(input.t, 100);
  const action = String(input.action ?? "");

  try {
    if (!(await isValidTarget(t))) return json({ error: "Not found." }, 404);
    const visitor = (await visitorId(true))!;

    if (action === "view") await recordView(t, visitor);
    else if (action === "like" || action === "unlike") await setLike(t, visitor, action === "like");
    else if (action === "comment") {
      if (input.website) return json(await getEngagement(t, visitor)); // honeypot filled: a bot, silently ignore
      const name = clean(input.name, 40) || "Guest";
      const body = clean(input.body, 600);
      if (body.length < 2) return json({ error: "Write a comment first." }, 400);
      try {
        await addComment(t, visitor, name, body);
      } catch (e) {
        return json({ error: (e as Error).message }, 429);
      }
    } else return json({ error: "Unknown action." }, 400);

    return json(await getEngagement(t, visitor));
  } catch (e) {
    console.error("[engage] POST", (e as Error).message);
    return json({ error: "Unavailable right now." }, 503);
  }
}
