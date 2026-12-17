import type { PublicPostSummary } from "@pinjie/api-client";

import { ArticleCover } from "./CoverImage";
import { ReadingLink } from "./ReadingLink";
import { getCategoryTheme } from "./theme";
import { formatPublished } from "./urls";

export function ArticleCard({
  post,
  showDate = true,
}: {
  post: PublicPostSummary;
  showDate?: boolean;
}) {
  const categoryTheme = getCategoryTheme(post.category);

  return (
    <article className="flex min-w-0 flex-col overflow-hidden rounded-[14px] bg-card shadow-card">
      <ReadingLink
        href={`/posts/${post.slug}`}
        aria-label={`阅读：${post.title}`}
        className="block"
      >
        <ArticleCover
          src={post.cover_url}
          thumbSrc={post.cover_thumb_url}
          title={post.title}
          category={post.category}
          variant="card"
        />
      </ReadingLink>
      <div className="flex flex-1 flex-col items-start px-6 pb-6 pt-5">
        {post.category && (
          <ReadingLink
            href={`/categories/${post.category.slug}`}
            className="inline-block rounded-pill px-2.5 py-[3px] text-badge font-bold transition-opacity duration-hover hover:opacity-85 [overflow-wrap:anywhere]"
            style={{
              backgroundColor: categoryTheme.tint,
              color: categoryTheme.text,
            }}
          >
            {post.category.name}
          </ReadingLink>
        )}
        <h2 className="mt-2.5 min-h-[3em] w-full font-serif text-card-title font-bold text-[var(--text)] [overflow-wrap:anywhere]">
          <ReadingLink
            href={`/posts/${post.slug}`}
            className="line-clamp-2 transition-colors duration-hover hover:text-[var(--brand)]"
          >
            {post.title}
          </ReadingLink>
        </h2>
        <div className="mt-2 min-h-[5.1em] w-full text-summary text-[var(--text-sub)]">
          {post.summary?.trim() && (
            <p className="line-clamp-3 [overflow-wrap:anywhere]">
              {post.summary}
            </p>
          )}
        </div>
        {(post.tags.length > 0 || showDate) && (
          <div className="mt-auto w-full space-y-3 pt-4">
            {post.tags.length > 0 && (
              <ul aria-label="文章标签" className="flex flex-wrap gap-1.5">
                {post.tags.slice(0, 3).map((tag) => (
                  <li key={tag.slug} className="min-w-0 max-w-full">
                    <ReadingLink
                      href={`/tags/${tag.slug}`}
                      className="inline-block rounded-pill px-2.5 py-1 text-badge font-medium transition-opacity duration-hover hover:opacity-85 [overflow-wrap:anywhere]"
                      style={{
                        backgroundColor: categoryTheme.tint,
                        color: categoryTheme.text,
                      }}
                    >
                      {tag.name}
                    </ReadingLink>
                  </li>
                ))}
              </ul>
            )}
            {showDate && (
              <time
                dateTime={post.published_at}
                className="block text-meta text-[var(--text-muted)]"
              >
                {formatPublished(post.published_at)}
              </time>
            )}
          </div>
        )}
      </div>
    </article>
  );
}
