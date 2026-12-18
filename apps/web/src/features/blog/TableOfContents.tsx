"use client";

import { useEffect, useState } from "react";

import { cn } from "@/lib/utils";
import type { TocHeading } from "./theme";

export function TableOfContents({
  headings,
  hasSiblings = false,
  sticky = true,
}: {
  headings: TocHeading[];
  hasSiblings?: boolean;
  sticky?: boolean;
}) {
  const [activeId, setActiveId] = useState<string>(headings[0]?.id ?? "");

  useEffect(() => {
    if (headings.length === 0) return;

    const syncFromHash = () => {
      const rawHash = window.location.hash.replace(/^#/, "");
      if (!rawHash) return;
      let hashId = rawHash;
      try {
        hashId = decodeURIComponent(rawHash);
      } catch {
        hashId = rawHash;
      }
      if (headings.some((item) => item.id === hashId)) {
        setActiveId(hashId);
      }
    };

    syncFromHash();
    window.addEventListener("hashchange", syncFromHash);

    if (typeof window.IntersectionObserver !== "function") {
      return () => window.removeEventListener("hashchange", syncFromHash);
    }

    const observer = new window.IntersectionObserver(
      (entries) => {
        const visible = entries.find((entry) => entry.isIntersecting);
        if (visible?.target.id) {
          setActiveId(visible.target.id);
        }
      },
      // 正文标题 scroll-margin-top 为 2rem(32px)，顶部裁切略小于 32px 可保证锚点跳转后高亮命中目标标题
      { rootMargin: "-24px 0px -65% 0px", threshold: 0.1 },
    );

    for (const item of headings) {
      const el = document.getElementById(item.id);
      if (el) observer.observe(el);
    }

    return () => {
      window.removeEventListener("hashchange", syncFromHash);
      observer.disconnect();
    };
  }, [headings]);

  if (headings.length === 0) return null;

  return (
    <nav
      aria-label="文章目录"
      className={cn(
        "overflow-y-auto px-1",
        sticky && "sticky top-8",
        hasSiblings ? "max-h-[42dvh] py-1" : "max-h-[calc(100dvh-4rem)] py-2",
      )}
    >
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
