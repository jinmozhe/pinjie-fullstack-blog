import type { Metadata } from "next";

import { TagsIndexReadingPage } from "@/features/blog";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "全部标签",
  description: "按主题标签浏览公开文章。",
  alternates: { canonical: "/tags" },
  openGraph: {
    title: "全部标签",
    description: "按主题标签浏览公开文章。",
    url: "/tags",
    type: "website",
  },
};

export default function TagsPage() {
  return <TagsIndexReadingPage />;
}
