import type { Metadata } from "next";

import { AboutReadingPage, getBlogSite } from "@/features/blog";
import { blogAlternates } from "@/lib/public-origin";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const site = await getBlogSite();
  const title = "关于";
  const description = site.description || `关于 ${site.name}`;
  return {
    title,
    description,
    alternates: blogAlternates("/about"),
    openGraph: { title, description, url: "/about", type: "website" },
  };
}

export default function AboutPage() {
  return <AboutReadingPage />;
}
