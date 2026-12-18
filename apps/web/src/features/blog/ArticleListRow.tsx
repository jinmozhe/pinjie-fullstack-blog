import type { PublicPostSummary } from "@pinjie/api-client";

import { ArticleCover } from "./CoverImage";
import { ReadingLink } from "./ReadingLink";
import { formatDateIso } from "./urls";

/** 分类页文章列表行：页内分类已明确，省略分类胶囊，顶部展示标题与摘要，底部一行左日期右“阅读全文”主色链接。 */
export function ArticleListRow({ post }: { post: PublicPostSummary }) {
  return (
    <article className="flex flex-col gap-4 border-b border-[var(--line)] py-6 md:flex-row md:items-stretch md:gap-6">
      <ReadingLink
        href={`/posts/${post.slug}`}
        aria-label={`阅读：${post.title}`}
        className="block shrink-0 md:self-start"
      >
        <ArticleCover
          src={post.cover_url}
          thumbSrc={post.cover_thumb_url}
          title={post.title}
          category={post.category}
          variant="thumb"
        />
      </ReadingLink>
      <div className="flex min-w-0 flex-1 flex-col">
        <h2 className="font-serif text-list-title font-bold text-[var(--text)] [overflow-wrap:anywhere]">
          <ReadingLink
            href={`/posts/${post.slug}`}
            className="line-clamp-2 transition-colors duration-hover hover:text-[var(--brand)]"
          >
            {post.title}
          </ReadingLink>
        </h2>
        {post.summary?.trim() && (
          <p className="mt-2 line-clamp-2 text-summary text-[var(--text-sub)] [overflow-wrap:anywhere]">
            {post.summary}
          </p>
        )}
        <div className="mt-auto flex items-center justify-between gap-4 pt-3">
          <time
            dateTime={post.published_at}
            className="text-meta text-[var(--text-muted)]"
          >
            {formatDateIso(post.published_at)}
          </time>
          <ReadingLink
            href={`/posts/${post.slug}`}
            aria-label={`阅读全文：${post.title}`}
            className="-my-3 inline-flex min-h-11 shrink-0 items-center gap-1 text-meta font-medium text-[var(--brand)] transition-colors duration-hover hover:text-[var(--brand-deep)]"
          >
            <span>阅读全文</span>
            <span aria-hidden="true">→</span>
          </ReadingLink>
        </div>
      </div>
    </article>
  );
}
