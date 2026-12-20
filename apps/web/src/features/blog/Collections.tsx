import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { blogAlternates } from "@/lib/public-origin";
import { ArticleList } from "./ArticleList";
import { BlogShell } from "./BlogShell";
import { getBlogSite, getPublicPosts, getPublicTaxonomy } from "./data";
import { ReadingLink } from "./ReadingLink";
import { CollectionGraph, OrderedReading, sharing } from "./SearchPresentation";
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

async function series(slug: string) {
  const topic = await getPublicTaxonomy("tags", slug);
  if (!topic.seo?.series || !topic.seo.selections?.length) notFound();
  return { topic, seo: topic.seo, chapters: topic.seo.selections, path: `/series/${topic.slug}` };
}

export async function seriesMetadata(slug: string): Promise<Metadata> {
  const [{ topic, seo, chapters, path }, site] = await Promise.all([series(slug), getBlogSite()]);
  const title = `${seo.title || topic.name} · 系列专题`;
  const description =
    seo.description ||
    seo.introduction?.slice(0, 200) ||
    `${chapters.length} 篇专题文章，从《${chapters[0]?.title}》开始阅读。`;
  return {
    title,
    description,
    alternates: blogAlternates(path),
    ...sharing(site, title, description, path, seo.share_image),
    ...(seo.index_mode === "noindex" ? { robots: { index: false, follow: true } } : {}),
  };
}

export async function Series({ slug }: { slug: string }) {
  const { topic, seo, chapters, path } = await series(slug);
  return (
    <BlogShell activeRoute="page">
      <article className="mx-auto max-w-[720px] [overflow-wrap:anywhere]">
        <p className="mb-3 text-meta text-[var(--text-muted)]">系列专题 · 共 {chapters.length} 篇</p>
        <h1 className="font-serif text-article-title font-bold">{topic.name}</h1>
        {seo.introduction && (
          <p className="my-6 whitespace-pre-line leading-relaxed text-[var(--text-sub)]">
            {seo.introduction}
          </p>
        )}
        <h2 className="mb-3 mt-10 font-serif text-section font-bold">阅读顺序</h2>
        <OrderedReading posts={chapters} />
        <ReadingLink
          className="mt-6 inline-flex min-h-11 items-center text-[var(--brand)] hover:underline"
          href={`/tags/${slug}`}
        >
          查看这个标签的全部文章
        </ReadingLink>
      </article>
      <CollectionGraph name={topic.name} path={path} posts={chapters} />
    </BlogShell>
  );
}
