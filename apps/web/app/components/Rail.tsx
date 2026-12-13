"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

// The screens, grouped by what a curator comes to do: watch the collateral, check a listing or a vault, or learn the method.
const GROUPS = [
  {
    label: "Monitor",
    screens: [
      { href: "/markets", label: "Markets", match: "/markets" },
      { href: "/map", label: "Kamino map", match: "/map" },
      { href: "/report", label: "Report", match: "/reserves" },
    ],
  },
  {
    label: "Check",
    screens: [
      { href: "/what-if", label: "What-if", match: "/what-if" },
      { href: "/vault", label: "Vault check", match: "/vault" },
    ],
  },
  {
    label: "Learn",
    screens: [
      { href: "/replay", label: "Replay", match: "/replay" },
      { href: "/method", label: "Method", match: "/method" },
      { href: "/recompute", label: "Recompute CLI", match: "/recompute" },
    ],
  },
];

export function Rail() {
  const path = usePathname();
  const nav = useRef<HTMLElement>(null);
  // On a phone the screens scroll sideways in one row: bring the current one into view, without moving the page.
  useEffect(() => {
    const n = nav.current;
    const on = n?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!n || !on || n.scrollWidth <= n.clientWidth) return;
    n.scrollLeft = on.offsetLeft - n.offsetLeft - (n.clientWidth - on.offsetWidth) / 2;
  }, [path]);
  return (
    <header className="rail">
      <Link className="word" href="/" aria-label="Brinell, home">
        <span className="word-mark" aria-hidden="true" />Brinell
      </Link>
      <nav className="rail-nav" aria-label="Screens" ref={nav}>
        {GROUPS.map((g) => (
          <div className="rail-group" key={g.label}>
            <p className="rail-label" aria-hidden="true">{g.label}</p>
            <ul>
              {g.screens.map((s) => (
                <li key={s.href}>
                  <Link href={s.href} aria-current={path.startsWith(s.match) ? "page" : undefined}>{s.label}</Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      <p className="net"><span className="net-dot" aria-hidden="true" />Devnet program, mainnet data. Figures computed by Brinell.</p>
    </header>
  );
}
