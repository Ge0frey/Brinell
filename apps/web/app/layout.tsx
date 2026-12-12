import type { Metadata } from "next";
import { Hanken_Grotesk, Martian_Mono } from "next/font/google";
import { Rail } from "./components/Rail";
import "./globals.css";

const martianMono = Martian_Mono({
  subsets: ["latin"],
  axes: ["wdth"],
  variable: "--font-martian-mono",
  display: "swap",
});

const hankenGrotesk = Hanken_Grotesk({
  subsets: ["latin"],
  variable: "--font-hanken-grotesk",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Brinell: what it costs to fake a Kamino collateral's price",
  description:
    "For each Kamino lending collateral, Brinell prices a push of the pool its oracle reads against what that push would let an attacker borrow, and publishes the verdict to a devnet program other programs can check.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${martianMono.variable} ${hankenGrotesk.variable}`}>
      <body>
        <a className="skip" href="#main">Skip to content</a>
        <Rail />
        <main id="main" className="app-main">{children}</main>
      </body>
    </html>
  );
}
