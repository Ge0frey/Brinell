export default function Loading() {
  return (
    <div className="frame">
      <div className="frame-head"><h1>Markets overview</h1></div>
      <p className="notice">Devnet program, mainnet data · figures computed by Brinell</p>
      <div className="skel-tray" aria-hidden="true"><div /><div /><div /></div>
      <p className="state-note" role="status"><span>Reading reports from devnet and caps from Kamino…</span></p>
    </div>
  );
}
