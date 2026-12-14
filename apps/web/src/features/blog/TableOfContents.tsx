"use client";

import { useEffect, useState } from "react";

import { cn } from "@/lib/utils";
import type { TocHeading } from "./theme";

export function TableOfContents({ headings }: { headings: TocHeading[] }) {
  const [activeId, setActiveId] = useState<string>(headings[0]?.id ?? "");

  useEffect(() => {
    if (headings.length === 0 || typeof window.IntersectionObserver !== "function")
      return;
    const observer = new window.IntersectionObserver(
      (entries) => {
        const visible = entries.find((entry) => entry.isIntersecting);
        if (visible?.target.id) {
          setActiveId(visible.target.id);
        }
      },
      { rootMargin: "-80px 0px -65% 0px", threshold: 0.1 },
    );

    for (const item of headings) {
      const el = document.getElementById(item.id);
      if (el) observer.observe(el);
    }

    return () => observer.disconnect();
  }, [headings]);

  if (headings.length === 0) return null;

  return (
    <nav aria-label="文章目录" className="sticky top-8 pt-2">
      <div className="mb-3.5 text-[13px] font-bold tracking-[0.08em] text-[var(--text-muted)]">
        目录
      </div>
      <ul className="space-y-0">
        {headings.map((item) => {
          const active = activeId === item.id;
          return (
            <li key={item.id}>
              <a
                href={`#${item.id}`}
                aria-current={active ? "location" : undefined}
                onClick={() => setActiveId(item.id)}
                className={cn(
                  "block border-l-2 py-1.5 text-[14px] leading-snug transition-colors duration-hover [overflow-wrap:anywhere]",
                  item.level === 3 ? "pl-6" : "pl-3.5",
                  active
                    ? "border-[var(--brand)] font-bold text-[var(--brand)]"
                    : "border-[var(--line)] font-normal text-[var(--text-sub)] hover:text-[var(--brand)]",
                )}
              >
                {item.text}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
