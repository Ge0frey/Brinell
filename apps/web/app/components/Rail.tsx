"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

const SCREENS = [
  { href: "/markets", label: "Markets", match: "/markets" },
  { href: "/map", label: "Kamino map", match: "/map" },
  { href: "/report", label: "Report", match: "/reserves" },
  { href: "/vault", label: "Vault check", match: "/vault" },
  { href: "/replay", label: "Replay", match: "/replay" },
  { href: "/what-if", label: "What-if", match: "/what-if" },
  { href: "/method", label: "Method", match: "/method" },
  { href: "/recompute", label: "Recompute CLI", match: "/recompute" },
];

export function Rail() {
  const path = usePathname();
  return (
    <header className="rail">
      <Link className="word" href="/markets">Brinell</Link>
      <nav className="rail-nav" aria-label="Screens">
        <ul>
          {SCREENS.map((s) => (
            <li key={s.href}>
              <Link href={s.href} aria-current={path.startsWith(s.match) ? "true" : undefined}>{s.label}</Link>
            </li>
          ))}
        </ul>
      </nav>
      <p className="net">Devnet program<br />mainnet data</p>
    </header>
  );
}
