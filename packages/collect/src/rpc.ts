import {
  createDefaultRpcTransport,
  createSolanaRpcFromTransport,
  isSolanaError,
  SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR,
  type Rpc,
  type RpcTransport,
  type SolanaRpcApi,
} from "@solana/kit";

export type MainnetRpc = Rpc<SolanaRpcApi>;

/** Waits before each retry of a request the endpoint refused with 429: about 1.75 s in all. */
export const RETRY_DELAYS_MS = [250, 500, 1_000];

const tooMany = (e: unknown) =>
  isSolanaError(e, SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR) && e.context.statusCode === 429;

/** A transport that retries a request refused for its rate (HTTP 429), backing off; every other error passes through. */
export function retryOn429(inner: RpcTransport, delays = RETRY_DELAYS_MS): RpcTransport {
  return (async (config: Parameters<RpcTransport>[0]) => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await inner(config);
      } catch (e) {
        if (attempt >= delays.length || !tooMany(e) || config.signal?.aborted) throw e;
        await new Promise((r) => setTimeout(r, delays[attempt]));
      }
    }
  }) as RpcTransport;
}

/** Mainnet reads (Kamino, Scope, pools). The URL embeds an API key, so it only ever lives server-side. */
export function mainnetRpc(url = process.env.MAINNET_RPC_URL): MainnetRpc {
  if (!url) throw new Error("MAINNET_RPC_URL is not set");
  return createSolanaRpcFromTransport(retryOn429(createDefaultRpcTransport({ url })));
}

export function base64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64");
}
