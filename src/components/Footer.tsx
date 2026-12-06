import type { CSSProperties } from "react";
import { portfolio } from "@/data/portfolio";
import TornEdge from "./TornEdge";
import { Suits } from "./Icons";
import { SiteViews } from "./Engage";

export default function Footer() {
  const { person, socials } = portfolio;
  const year = new Date().getFullYear();
  const name = `${person.firstName} ${person.lastName}`;

  return (
    <footer className="footer">
      <TornEdge position="top" seed={93} />
      <div className="container">
        <p className="footer__big" aria-hidden="true" style={{ "--len": name.length } as CSSProperties}>
          {name.split("").map((c, i) => (
            <span key={i} style={{ "--i": i } as CSSProperties}>
              {c === " " ? " " : c}
            </span>
          ))}
        </p>
        <div className="footer__row">
          <p>
            © {year} {name} <Suits />
          </p>
          <SiteViews />
          <ul className="footer__socials" aria-label="Social links">
            {socials.map((s) => (
              <li key={s.label}>
                <a href={s.url} target="_blank" rel="noopener noreferrer">
                  {s.label}
                </a>
              </li>
            ))}
          </ul>
          <a href="#top" className="footer__top">
            Back to top ↑
          </a>
        </div>
      </div>
    </footer>
  );
}
