import type { NextConfig } from "next";
import path from "node:path";

// Local runs read the repository's .env; variables already set (as on Vercel) win. `next dev` can't take Node's
// --env-file flag: it passes the flags to its worker through NODE_OPTIONS, where Node refuses that one.
try {
  process.loadEnvFile(path.join(import.meta.dirname, "../../.env"));
} catch (e) {
  if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
}

const nextConfig: NextConfig = {
  // The workspace packages ship TypeScript source.
  transpilePackages: ["@brinell/engine", "@brinell/collect"],
  // The chain SDKs are bundled into the server build, not loaded from node_modules at runtime: their
  // dependencies mix CommonJS and ES modules, which the bundler resolves and Node 22's require() does not.
  outputFileTracingRoot: path.join(import.meta.dirname, "../.."),
  poweredByHeader: false,
};

export default nextConfig;
