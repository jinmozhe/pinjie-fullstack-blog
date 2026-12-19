import { Pagination, PaginationContent } from "@/components/ui/pagination";
import { cn } from "@/lib/utils";
import { ReadingLink } from "./ReadingLink";
import { listUrl } from "./urls";

export function ArticlePagination({
  page,
  totalPages,
  path,
  query,
}: {
  page: number;
  totalPages: number;
  path: string;
  query?: string;
}) {
  if (totalPages <= 1) return null;
  const pages = [...new Set([1, page - 1, page, page + 1, totalPages])]
    .filter((n) => n > 0 && n <= totalPages)
    .sort((a, b) => a - b);

  return (
    <Pagination className="mt-10">
      <PaginationContent className="gap-1">
        <li>
          {page > 1 ? (
            <ReadingLink
              href={listUrl(path, page - 1, query)}
              className="inline-flex h-11 items-center px-2 text-[13px] font-medium text-[var(--text-sub)] transition-colors duration-hover hover:text-[var(--brand)]"
            >
              上一页
            </ReadingLink>
          ) : (
            <span
              aria-disabled="true"
              className="inline-flex h-11 items-center px-2 text-[13px] text-[var(--text-muted)] opacity-60"
            >
              上一页
            </span>
          )}
        </li>
        {pages.map((number, i) => (
          <li
            key={number}
            className={cn(
              "items-center gap-1",
              number === page ? "flex" : "hidden sm:flex",
            )}
          >
            {i > 0 && number - (pages[i - 1] ?? 0) > 1 && (
              <span aria-hidden="true" className="px-1 text-[13px] text-[var(--text-muted)]">
                …
              </span>
            )}
            <ReadingLink
              href={listUrl(path, number, query)}
              aria-label={`第 ${number} 页`}
              aria-current={number === page ? "page" : undefined}
              className="group inline-flex h-11 min-w-11 items-center justify-center rounded-full"
            >
              <span
                className={cn(
                  "inline-flex h-7 min-w-7 items-center justify-center rounded-full px-1.5 text-[13px] transition-colors duration-hover",
                  number === page
                    ? "bg-[var(--brand)] font-bold text-white"
                    : "text-[var(--text-sub)] group-hover:bg-[var(--brand-tint)] group-hover:text-[var(--brand)]",
                )}
              >
                {number}
              </span>
            </ReadingLink>
          </li>
        ))}
        <li>
          {page < totalPages ? (
            <ReadingLink
              href={listUrl(path, page + 1, query)}
              className="inline-flex h-11 items-center px-2 text-[13px] font-bold text-[var(--brand)] transition-colors duration-hover hover:text-[var(--brand-deep)]"
            >
              下一页
            </ReadingLink>
          ) : (
            <span
              aria-disabled="true"
              className="inline-flex h-11 items-center px-2 text-[13px] text-[var(--text-muted)] opacity-60"
            >
              下一页
            </span>
          )}
        </li>
      </PaginationContent>
    </Pagination>
  );
}
