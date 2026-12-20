import type { Metadata } from "next";

import { StandaloneReadingPage, getStandalonePage } from "@/features/blog";
import { blogAlternates } from "@/lib/public-origin";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const { title, description, keywords } = await getStandalonePage(slug);
  return {
    title,
    description,
    keywords,
    alternates: blogAlternates(`/${slug}`),
    openGraph: { title, description, url: `/${slug}`, type: "website" },
  };
}

export default async function Page({ params }: Props) {
  const { slug } = await params;
  return <StandaloneReadingPage slug={slug} />;
}
