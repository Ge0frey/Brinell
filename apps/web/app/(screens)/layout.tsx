// Every screen sits beside the rail. The landing, outside this group, brings its own nav, main and footer.
import { Rail } from "@/app/components/Rail";

export default function ScreensLayout({ children }: LayoutProps<"/">) {
  return (
    <>
      <Rail />
      <main id="main" className="app-main">{children}</main>
    </>
  );
}
