import "@fontsource/noto-sans-sc/400.css";
import "@fontsource/noto-sans-sc/500.css";
import "@fontsource/noto-sans-sc/700.css";
import "@fontsource/noto-serif-sc/600.css";
import "@fontsource/noto-serif-sc/700.css";
import type { Metadata } from "next";
import type { ReactNode } from "react";

import "./globals.css";
import { getBlogSite } from "@/features/blog";
import { publicOrigin } from "@/lib/public-origin";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const site = await getBlogSite();
  return {
    metadataBase: publicOrigin(),
    title: { default: site.title, template: `%s | ${site.name}` },
    description: site.description,
    alternates: {
      types: {
        "application/rss+xml": "/rss.xml",
      },
    },
    ...(site.logo_url ? { icons: { icon: site.logo_url } } : {}),
  };
}

export default function RootLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
