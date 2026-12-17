import type { PublicPostSummary } from "@pinjie/api-client";

import { ArticleCover } from "./CoverImage";
import { ReadingLink } from "./ReadingLink";
import { getCategoryTheme } from "./theme";
import { formatDateIso } from "./urls";

export function ArticleListRow({ post }: { post: PublicPostSummary }) {
  const categoryTheme = getCategoryTheme(post.category);

  return (
    <article className="flex flex-col gap-4 border-b border-[var(--line)] py-6 first:pt-2 md:flex-row md:items-start md:gap-6">
      <ReadingLink
        href={`/posts/${post.slug}`}
        aria-label={`阅读：${post.title}`}
        className="block shrink-0"
      >
        <ArticleCover
          src={post.cover_url}
          thumbSrc={post.cover_thumb_url}
          title={post.title}
          category={post.category}
          variant="thumb"
        />
      </ReadingLink>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-3">
          {post.category && (
            <ReadingLink
              href={`/categories/${post.category.slug}`}
              className="inline-block rounded-pill px-2.5 py-[3px] text-badge font-bold transition-opacity duration-hover hover:opacity-85"
              style={{
                backgroundColor: categoryTheme.tint,
                color: categoryTheme.text,
              }}
            >
              {post.category.name}
            </ReadingLink>
          )}
          <time
            dateTime={post.published_at}
            className="text-meta text-[var(--text-muted)]"
          >
            {formatDateIso(post.published_at)}
          </time>
        </div>
        <h2 className="mt-2 font-serif text-list-title font-bold text-[var(--text)] [overflow-wrap:anywhere]">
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
      </div>
    </article>
  );
}
