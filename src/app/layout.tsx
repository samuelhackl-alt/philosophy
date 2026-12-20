import type { Metadata, Viewport } from "next";

import { site } from "@/config/site";

export const metadata: Metadata = {
  title: { default: `${site.name} – ${site.claim}`, template: `%s – ${site.name}` },
  description: site.description,
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang={site.language}>
      <body>{children}</body>
    </html>
  );
}
