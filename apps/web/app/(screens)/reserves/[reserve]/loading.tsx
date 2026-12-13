export default function Loading() {
  return (
    <div className="frame">
      <div className="frame-head"><h1>Reserve report</h1></div>
      <ol className="steps" role="status">
        <li className="now"><span className="tick">→</span>Reading report</li>
        <li><span className="tick" />Tracing feed</li>
        <li><span className="tick" />Loading inputs</li>
      </ol>
    </div>
  );
}
