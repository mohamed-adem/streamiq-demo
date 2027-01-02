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
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
