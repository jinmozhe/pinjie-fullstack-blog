import "@fontsource/noto-sans-sc/400.css";
import "@fontsource/noto-sans-sc/500.css";
import "@fontsource/noto-sans-sc/700.css";
import "@fontsource/noto-serif-sc/600.css";
import "@fontsource/noto-serif-sc/700.css";
import type { Metadata } from "next";
import type { ReactNode } from "react";

import "./globals.css";
import { getBlogSite, ReadingVitals } from "@/features/blog";
import { blogAlternates, indexingEnabled, publicOrigin } from "@/lib/public-origin";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const site = await getBlogSite();
  return {
    metadataBase: publicOrigin(),
    ...(!indexingEnabled() ? { robots: { index: false, follow: true } } : {}),
    title: { default: site.title, template: `%s | ${site.name}` },
    description: site.description,
    alternates: blogAlternates(),
    ...(site.logo_url ? { icons: { icon: site.logo_url } } : {}),
  };
}

export default function RootLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="zh-CN">
      <body>
        {children}
        {process.env.WEB_VITALS === "true" && <ReadingVitals />}
      </body>
    </html>
  );
}
