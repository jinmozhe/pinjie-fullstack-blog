import type { Metadata } from "next";

import { StandaloneReadingPage, getBlogSite, getStandalonePage, sharing } from "@/features/blog";
import { blogAlternates } from "@/lib/public-origin";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const [{ title, description, keywords }, site] = await Promise.all([getStandalonePage(slug), getBlogSite()]);
  return {
    title,
    description,
    keywords,
    alternates: blogAlternates(`/${slug}`),
    ...sharing(site, title, description, `/${slug}`),
  };
}

export default async function Page({ params }: Props) {
  const { slug } = await params;
  return <StandaloneReadingPage slug={slug} />;
}
