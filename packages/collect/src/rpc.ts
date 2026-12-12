import { createSolanaRpc, type Rpc, type SolanaRpcApi } from "@solana/kit";

export type MainnetRpc = Rpc<SolanaRpcApi>;

/** Mainnet reads (Kamino, Scope, pools). The URL embeds an API key, so it only ever lives server-side. */
export function mainnetRpc(url = process.env.MAINNET_RPC_URL): MainnetRpc {
  if (!url) throw new Error("MAINNET_RPC_URL is not set");
  return createSolanaRpc(url);
}

export function base64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64");
}
