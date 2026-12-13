import { PageHead } from "@/app/components/PageHead";
export default function Loading() {
  return (
    <div className="frame">
      <PageHead eyebrow="Report" title="Reserve report" />
      <ol className="steps" role="status">
        <li className="now"><span className="tick">→</span>Reading report</li>
        <li><span className="tick" />Tracing feed</li>
        <li><span className="tick" />Loading inputs</li>
      </ol>
    </div>
  );
}
