import type { PageResultPublicPostSummary } from "@pinjie/api-client";
import { BookOpen } from "lucide-react";

import { ArticleCard } from "./ArticleCard";
import { ArticleListRow } from "./ArticleListRow";
import { ArticlePagination } from "./ArticlePagination";
import { ReadingLink } from "./ReadingLink";

export function ArticleList({
  data,
  path,
  query,
  filtered = false,
  layout = "grid",
  showPagination = true,
  showDate = true,
  emptyTitle,
  emptyDescription,
  emptyActionLabel,
}: {
  data: PageResultPublicPostSummary;
  path: string;
  query?: string;
  filtered?: boolean;
  layout?: "grid" | "rows";
  showPagination?: boolean;
  showDate?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyActionLabel?: string;
}) {
  const resolvedEmptyTitle =
    emptyTitle ?? (filtered ? "没有找到匹配的文章" : "暂无文章");
  const resolvedEmptyDescription =
    emptyDescription ??
    (filtered
      ? "可以换个关键词，或浏览全部文章。"
      : "新的内容发布后，会出现在这里。");
  const resolvedEmptyActionLabel =
    emptyActionLabel ?? "清除条件，浏览全部文章";

  return (
    <section aria-label="文章列表">
      {data.items.length ? (
        layout === "rows" ? (
          <div className="border-t border-[var(--line)]">
            {data.items.map((post) => (
              <ArticleListRow key={post.slug} post={post} />
            ))}
          </div>
        ) : (
          <div className="grid min-w-0 grid-cols-1 gap-8 md:grid-cols-2 xl:grid-cols-3">
            {data.items.map((post) => (
              <ArticleCard key={post.slug} post={post} showDate={showDate} />
            ))}
          </div>
        )
      ) : (
        <div className="py-16 text-center">
          <BookOpen
            size={32}
            className="mx-auto mb-5 text-[var(--text-muted)]"
            aria-hidden="true"
          />
          <h2 className="font-serif text-[20px] font-bold text-[var(--text)]">
            {resolvedEmptyTitle}
          </h2>
          <p className="mt-3 text-[15px] text-[var(--text-sub)]">
            {resolvedEmptyDescription}
          </p>
          {filtered && (
            <ReadingLink
              href="/"
              className="mt-6 inline-flex min-h-11 items-center px-4 py-2 text-[14px] font-bold text-[var(--brand)] transition-colors duration-hover hover:text-[var(--brand-deep)]"
            >
              {resolvedEmptyActionLabel}
            </ReadingLink>
          )}
        </div>
      )}
      {showPagination && (
        <ArticlePagination
          page={data.page}
          totalPages={data.total_pages}
          path={path}
          query={query}
        />
      )}
    </section>
  );
}
