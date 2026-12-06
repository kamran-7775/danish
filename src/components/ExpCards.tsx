"use client";

/**
 * Experience as a deck of cards. Every 10 seconds the front card slides out to one side
 * and the next one comes forward, alternating left and right. Pauses on hover/focus,
 * and stays still for people who prefer reduced motion. The dots pick a card directly.
 */
import { useEffect, useState, type CSSProperties } from "react";

type Exp = { period: string; role: string; description: string };
const INTERVAL = 10000;
const OUT_MS = 650; // length of the slide-out animation (match .exp-card.is-out in CSS)

export default function ExpCards({ items }: { items: Exp[] }) {
  const [front, setFront] = useState(0);
  const [out, setOut] = useState<"left" | "right" | null>(null);
  const [paused, setPaused] = useState(false);
  const n = items.length;

  const go = (to: number) => {
    if (out || n < 2 || to === front) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) return setFront(to);
    setOut(front % 2 === 0 ? "right" : "left"); // alternate the side it slides to
    window.setTimeout(() => {
      setFront(to);
      setOut(null);
    }, OUT_MS);
  };

  useEffect(() => {
    if (n < 2 || paused) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const id = window.setTimeout(() => go((front + 1) % n), INTERVAL);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [front, paused, n]);

  return (
    <div
      className="exp-deck"
      data-reveal
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <ul className="exp-deck__stack" aria-live="polite">
        {items.map((x, i) => {
          const depth = (i - front + n) % n; // 0 = front card
          return (
            <li
              key={x.period + x.role}
              className={`exp-card${depth === 0 && out ? ` is-out is-out--${out}` : ""}`}
              style={{ "--depth": depth, zIndex: n - depth } as CSSProperties}
              aria-hidden={depth !== 0}
            >
              <p className="exp-card__period">{x.period}</p>
              <p className="exp-card__role">{x.role}</p>
              <p className="exp-card__desc">{x.description}</p>
            </li>
          );
        })}
      </ul>
      {n > 1 && (
        <div className="exp-deck__dots" role="group" aria-label="Choose experience">
          {items.map((x, i) => (
            <button
              key={x.role}
              type="button"
              aria-label={x.role}
              aria-pressed={i === front}
              className={i === front ? "is-on" : ""}
              onClick={() => go(i)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
