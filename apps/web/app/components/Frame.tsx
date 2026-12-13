"use client";
// Every screen sits beside the rail; the landing at / brings its own nav, main and footer.
import { usePathname } from "next/navigation";
import { Rail } from "./Rail";

export function Frame({ children }: { children: React.ReactNode }) {
  if (usePathname() === "/") return children;
  return (
    <>
      <Rail />
      <main id="main" className="app-main">{children}</main>
    </>
  );
}
