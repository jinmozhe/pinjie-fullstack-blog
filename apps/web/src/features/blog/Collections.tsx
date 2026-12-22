import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { blogAlternates } from "@/lib/public-origin";
import { ArticleList } from "./ArticleList";
import { BlogShell } from "./BlogShell";
import { getBlogSite, getPublicPosts } from "./data";
import { CollectionGraph, sharing } from "./SearchPresentation";
import { listUrl, pageNumber, type ReadingSearchParams } from "./urls";

async function archive(params: ReadingSearchParams) {
  const page = pageNumber(params.page);
  if (!page) notFound();
  const data = await getPublicPosts({ page });
  if (page > 1 && page > data.total_pages) notFound();
  const title = page === 1 ? "文章归档" : `文章归档 · 第 ${page} 页`;
  return { data, title, path: listUrl("/archives", page) };
}

export async function archiveMetadata(params: ReadingSearchParams): Promise<Metadata> {
  const [{ data, title, path }, site] = await Promise.all([archive(params), getBlogSite()]);
  const description = `按发布时间浏览${site.name}的全部 ${data.total} 篇公开文章。`;
  return {
    title,
    description,
    alternates: blogAlternates(path),
    ...sharing(site, title, description, path),
    ...(!data.total ? { robots: { index: false, follow: true } } : {}),
  };
}

export async function Archives({ params }: { params: ReadingSearchParams }) {
  const { data, title, path } = await archive(params);
  return (
    <BlogShell activeRoute="page">
      <h1 className="font-serif text-article-title font-bold">{title}</h1>
      <p className="mb-8 mt-3 text-[var(--text-sub)]">共 {data.total} 篇，按首次发布时间倒序排列。</p>
      <ArticleList data={data} path="/archives" layout="rows" />
      <CollectionGraph name={title} path={path} posts={data.items} />
    </BlogShell>
  );
}
