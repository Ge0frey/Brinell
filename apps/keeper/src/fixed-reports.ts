// The two reports published before the engine computes any: fixed figures, written with engine version 0,
// which the web app labels "Fixed figures, not yet computed". The keeper replaces them with computed ones.
import { PublicKey } from "@solana/web3.js";
import { liveClampedFigures, PST_LIVE, WHAT_IFS, whatIfReserve } from "@brinell/collect";

const whatIf = WHAT_IFS[0]!;

export const PST = {
  market: new PublicKey(PST_LIVE.market),
  reserve: new PublicKey(PST_LIVE.reserve),
  mint: new PublicKey(PST_LIVE.mint),
};
export const WHAT_IF_NAME = whatIf.name;
export const liveFigures = (slot: bigint) => liveClampedFigures(slot, PST_LIVE.depositLimit);
export const whatIfFigures = (slot: bigint) => whatIf.fixed.figures(slot);
export const whatIfPst = () => ({ market: new PublicKey(whatIf.market), reserve: whatIfReserve(whatIf.name), mint: new PublicKey(whatIf.mint) });
