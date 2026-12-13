export default function Loading() {
  return (
    <div className="frame">
      <div className="frame-head"><h1>Vault check</h1></div>
      <p className="notice">Two devnet vaults. Each calls <code>assert_safe</code> before it accepts a deposit.</p>
      <p className="state-note" role="status"><span>Reading the vaults and their reports from devnet…</span></p>
    </div>
  );
}
