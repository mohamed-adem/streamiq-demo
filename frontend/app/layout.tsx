import "@fontsource-variable/inter";
import type { Metadata } from "next";
import "./style.css";
const title = "StreamIQ · Weekly planner";
const description =
  "Plan fantasy basketball pickups for the week. StreamIQ finds who to add, who to drop and when, for the most projected points.";
export const metadata: Metadata = {
  metadataBase: new URL("https://streamiq-demo.vercel.app"),
  title,
  description,
  openGraph: {
    title,
    description,
    url: "/",
    siteName: "StreamIQ",
    type: "website",
  },
  twitter: { card: "summary_large_image", title, description },
};
// The hosted page shows its buttons before React is ready on slow phones. Remember
// the last early tap so the page can repeat it.
const earlyTap = `window.earlyTap=function(e){window.earlyTap.button=e.target.closest("button")};document.addEventListener("click",window.earlyTap,true)`;
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        {process.env.NEXT_PUBLIC_STREAMIQ_HOSTED === "1" && (
          <script dangerouslySetInnerHTML={{ __html: earlyTap }} />
        )}
        {children}
      </body>
    </html>
  );
}
