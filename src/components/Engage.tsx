"use client";

/**
 * Live views / likes / comments for one target ("site" or a project id).
 * Counts a view on mount, then polls every few seconds while the tab is visible,
 * so new likes and comments from other visitors show up on their own.
 */
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { Engagement } from "@/lib/db";

const POLL_MS = 5000;

async function call(target: string, body?: Record<string, unknown>): Promise<Engagement & { error?: string }> {
  const res = await fetch(body ? "/api/engage" : `/api/engage?t=${encodeURIComponent(target)}`, {
    method: body ? "POST" : "GET",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify({ t: target, ...body }) : undefined,
    cache: "no-store",
  });
  const data = await res.json().catch(() => ({ error: "Something went wrong." }));
  if (!res.ok) throw new Error(data.error || "Something went wrong.");
  return data;
}

/** Shared hook: live counts for a target, with a view recorded once. */
export function useEngagement(target: string, { poll = POLL_MS, countView = true } = {}) {
  const [data, setData] = useState<Engagement | null>(null);

  const refresh = useCallback(() => {
    call(target)
      .then(setData)
      .catch(() => {});
  }, [target]);

  useEffect(() => {
    let alive = true;
    setData(null);
    (countView ? call(target, { action: "view" }) : call(target))
      .then((d) => alive && setData(d))
      .catch(() => {});
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, poll);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [target, poll, countView, refresh]);

  return { data, setData, refresh };
}

const fmt = (n: number) => new Intl.NumberFormat("en", { notation: "compact" }).format(n);

function ago(sqlDate: string) {
  const t = new Date(sqlDate.replace(" ", "T") + "Z").getTime();
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`;
  return new Date(t).toLocaleDateString();
}

const NAME_KEY = "dn_comment_name";

/** Views + like button + comments, for the project modal. */
export default function Engage({ target }: { target: string }) {
  const { data, setData } = useEngagement(target);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [body, setBody] = useState("");
  const listRef = useRef<HTMLOListElement>(null);

  useEffect(() => setName(localStorage.getItem(NAME_KEY) ?? ""), []);

  const toggleLike = async () => {
    if (!data) return;
    const like = !data.liked;
    setData({ ...data, liked: like, likes: Math.max(0, data.likes + (like ? 1 : -1)) }); // instant feedback
    try {
      setData(await call(target, { action: like ? "like" : "unlike" }));
    } catch {
      setData(data); // undo
    }
  };

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const website = new FormData(e.currentTarget).get("website"); // honeypot
    setBusy(true);
    setError("");
    try {
      localStorage.setItem(NAME_KEY, name.trim());
      setData(await call(target, { action: "comment", name, body, website }));
      setBody("");
      listRef.current?.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="engage" aria-label="Views, likes and comments">
      <div className="engage__bar">
        <span className="engage__stat" title="Views">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
            <circle cx="12" cy="12" r="3" />
          </svg>
          <b>{data ? fmt(data.views) : "–"}</b> <span>views</span>
        </span>
        <button
          type="button"
          className={`engage__like${data?.liked ? " is-liked" : ""}`}
          onClick={toggleLike}
          disabled={!data}
          aria-pressed={!!data?.liked}
        >
          <svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M12 21s-7.5-4.6-9.5-9.2C1 8.2 3.2 4.5 7 4.5c2.1 0 3.7 1.1 5 2.9 1.3-1.8 2.9-2.9 5-2.9 3.8 0 6 3.7 4.5 7.3C19.5 16.4 12 21 12 21z" />
          </svg>
          <b>{data ? fmt(data.likes) : "–"}</b> <span>{data?.liked ? "Liked" : "Like"}</span>
        </button>
        <span className="engage__stat" title="Comments">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M21 12a8 8 0 0 1-11.6 7.1L3 21l1.9-6.4A8 8 0 1 1 21 12z" />
          </svg>
          <b>{data ? fmt(data.comments.length) : "–"}</b> <span>comments</span>
        </span>
        <span className="engage__live" aria-hidden="true">
          <i /> Live
        </span>
      </div>

      <form className="engage__form" onSubmit={submit}>
        <input
          className="engage__input engage__input--name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Your name"
          maxLength={40}
          aria-label="Your name"
          autoComplete="name"
        />
        <textarea
          className="engage__input"
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder="Write a comment…"
          maxLength={600}
          rows={2}
          required
          aria-label="Comment"
        />
        {/* honeypot: hidden from people, bots fill it in */}
        <input type="text" name="website" tabIndex={-1} autoComplete="off" className="engage__hp" aria-hidden="true" />
        <button type="submit" className="engage__send" disabled={busy || body.trim().length < 2}>
          {busy ? "Posting…" : "Post"}
        </button>
        {error && (
          <p className="engage__error" role="alert">
            {error}
          </p>
        )}
      </form>

      {data && data.comments.length > 0 && (
        <ol className="engage__list" ref={listRef} aria-live="polite">
          {data.comments.map((c) => (
            <li key={c.id}>
              <p className="engage__meta">
                <b>{c.name}</b> <time dateTime={c.createdAt}>{ago(c.createdAt)}</time>
              </p>
              <p className="engage__body">{c.body}</p>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** Small live "N views" line for the whole website (footer). */
export function SiteViews() {
  const { data } = useEngagement("site", { poll: 15000 });
  return (
    <span className="site-views" title="Website views">
      <i aria-hidden="true" /> {data ? fmt(data.views) : "–"} views
    </span>
  );
}
