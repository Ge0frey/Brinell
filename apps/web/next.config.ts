import type { NextConfig } from "next";
import path from "node:path";

const nextConfig: NextConfig = {
  // The workspace packages ship TypeScript source.
  transpilePackages: ["@brinell/engine", "@brinell/collect"],
  // The chain SDKs are bundled into the server build, not loaded from node_modules at runtime: their
  // dependencies mix CommonJS and ES modules, which the bundler resolves and Node 22's require() does not.
  outputFileTracingRoot: path.join(import.meta.dirname, "../.."),
  poweredByHeader: false,
};

export default nextConfig;
