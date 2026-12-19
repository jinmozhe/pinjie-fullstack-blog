import type { Metadata } from "next";

import { AboutReadingPage, getBlogSite } from "@/features/blog";
import { blogAlternates } from "@/lib/public-origin";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const site = await getBlogSite();
  const title = site.author && site.author.name !== site.name ? `关于 ${site.author.name}` : "关于";
  const description = site.author?.bio || site.description || `关于 ${site.name}`;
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
