import type { PublicTaxonomyCount } from "@pinjie/api-client";
import { Rss } from "lucide-react";
import Image from "next/image";
import type { ReactNode } from "react";

import { publicOrigin } from "@/lib/public-origin";
import { cn } from "@/lib/utils";
import { getAboutSlug, getBlogNavigation, getBlogSite } from "./data";
import { MobileNavigation } from "./MobileNavigation";
import { ReadingLink } from "./ReadingLink";
import { SearchDialog } from "./SearchDialog";
import { getCategoryTheme } from "./theme";

const navLinkClass =
  "inline-flex min-h-11 max-w-full items-center text-ui whitespace-nowrap transition-colors duration-hover";

function navLabelClass(active: boolean) {
  return cn(
    "border-b-2 py-1",
    active
      ? "border-[var(--brand)] font-bold text-[var(--brand)]"
      : "border-transparent text-[var(--text-sub)] hover:text-[var(--brand)]",
  );
}

/** 桌面导航在全部分类后展示可访问的关于页。 */
export function DesktopPrimaryNavigation({
  categories,
  category,
  isHomeActive,
  isAboutActive,
  aboutSlug,
}: {
  categories: PublicTaxonomyCount[];
  category?: string;
  isHomeActive: boolean;
  isAboutActive: boolean;
  aboutSlug: string | null;
}) {
  return (
    <nav
      aria-label="主导航"
      className="flex min-w-0 flex-wrap items-center justify-center gap-x-5 gap-y-1 lg:gap-x-7 xl:gap-x-8"
    >
      <ReadingLink
        href="/"
        aria-current={isHomeActive ? "page" : undefined}
        className={navLinkClass}
      >
        <span className={navLabelClass(isHomeActive)}>首页</span>
      </ReadingLink>
      {categories.map((item) => (
        <ReadingLink
          key={item.slug}
          href={`/categories/${item.slug}`}
          aria-current={category === item.slug ? "page" : undefined}
          title={item.name}
          className={navLinkClass}
        >
          <span
            className={cn(
              navLabelClass(category === item.slug),
              "max-w-[200px] truncate",
            )}
          >
            {item.name}
          </span>
        </ReadingLink>
      ))}
      {aboutSlug && <ReadingLink
        href={`/${aboutSlug}`}
        aria-current={isAboutActive ? "page" : undefined}
        className={navLinkClass}
      >
        <span className={navLabelClass(isAboutActive)}>关于</span>
      </ReadingLink>}
    </nav>
  );
}

/** 移动端固定顶部导航（< 768px）：采用纯白实底 fixed 定位与等高占位，避免滚动抖动和背景透底。 */
export function MobileTopHeader({
  brandName,
  siteName,
  logoUrl,
  query,
  children,
}: {
  brandName: string;
  siteName?: string | null;
  logoUrl?: string | null;
  query?: string;
  children: ReactNode;
}) {
  return (
    <>
      <header className="fixed inset-x-0 top-0 z-[var(--z-navigation)] flex h-16 items-center border-b border-[var(--line)] bg-[var(--surface)] px-page pr-3 transform-gpu md:hidden">
        <ReadingLink
          href="/"
          aria-label={`${siteName || brandName}首页`}
          className="flex min-h-11 min-w-0 flex-1 items-center gap-2.5"
        >
          <Image
            src={logoUrl || "/images/brand-logo.png"}
            alt=""
            aria-hidden="true"
            width={34}
            height={34}
            unoptimized
            className="h-[34px] w-[34px] shrink-0 rounded-[9px] object-contain"
          />
          <span className="truncate font-serif text-[18px] font-bold text-[var(--text)]">
            {brandName}
          </span>
        </ReadingLink>
        <div className="flex items-center">
          <SearchDialog query={query} />
          <a
            href="/rss.xml"
            aria-label="订阅 RSS"
            className="inline-flex h-11 w-10 items-center justify-center rounded-control text-[var(--text-sub)] transition-colors duration-hover hover:text-[var(--brand)]"
          >
            <Rss size={19} strokeWidth={1.9} aria-hidden="true" />
          </a>
          <MobileNavigation name={brandName}>{children}</MobileNavigation>
        </div>
      </header>
      <div aria-hidden="true" className="h-16 md:hidden" />
    </>
  );
}

/** 移动端右侧抽屉内容：包含主导航、热门标签与全部标签入口及 RSS 订阅。 */
export function MobileDrawerContent({
  categories,
  tags,
  category,
  tag,
  isHomeActive,
  isAboutActive,
  aboutSlug,
  brandName,
  brandDomain,
}: {
  categories: PublicTaxonomyCount[];
  tags: PublicTaxonomyCount[];
  category?: string;
  tag?: string;
  isHomeActive: boolean;
  isAboutActive: boolean;
  aboutSlug: string | null;
  brandName: string;
  brandDomain: string;
}) {
  return (
    <div className="flex flex-1 flex-col">
      <nav aria-label="主导航" className="flex flex-col gap-1">
        <ReadingLink
          href="/"
          aria-current={isHomeActive ? "page" : undefined}
          className={cn(
            "flex h-12 items-center gap-3 rounded-[10px] px-3.5 text-[16px] transition-colors duration-hover",
            isHomeActive
              ? "bg-[var(--brand-tint)] font-bold text-[var(--brand)]"
              : "font-medium text-[var(--text)] hover:bg-[var(--bg-top)]",
          )}
        >
          <span className="w-2 shrink-0" aria-hidden="true" />
          首页
        </ReadingLink>
        {categories.map((item: PublicTaxonomyCount) => {
          const active = category === item.slug;
          const theme = getCategoryTheme(item);
          return (
            <ReadingLink
              key={item.slug}
              href={`/categories/${item.slug}`}
              aria-current={active ? "page" : undefined}
              className={cn(
                "flex h-12 items-center gap-3 rounded-[10px] px-3.5 text-[16px] transition-colors duration-hover [overflow-wrap:anywhere]",
                active
                  ? "bg-[var(--brand-tint)] font-bold text-[var(--brand)]"
                  : "font-medium text-[var(--text)] hover:bg-[var(--bg-top)]",
              )}
            >
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ backgroundColor: theme.graphic }}
                aria-hidden="true"
              />
              <span className="min-w-0 flex-1">{item.name}</span>
            </ReadingLink>
          );
        })}
        {aboutSlug && <ReadingLink
          href={`/${aboutSlug}`}
          aria-current={isAboutActive ? "page" : undefined}
          className={cn(
            "flex h-12 items-center gap-3 rounded-[10px] px-3.5 text-[16px] transition-colors duration-hover",
            isAboutActive
              ? "bg-[var(--brand-tint)] font-bold text-[var(--brand)]"
              : "font-medium text-[var(--text)] hover:bg-[var(--bg-top)]",
          )}
        >
          <span className="w-2 shrink-0" aria-hidden="true" />
          关于
        </ReadingLink>}
      </nav>

      <div className="my-5 h-px bg-[var(--line)]" />
      <div className="px-3.5">
        <div
          className={cn(
            "flex items-center justify-between gap-2",
            tags.length > 0 && "mb-3.5",
          )}
        >
          <span className="text-[13px] font-bold tracking-[0.08em] text-[var(--text-muted)]">
            热门标签
          </span>
          <ReadingLink
            href="/tags"
            className="-my-2 inline-flex min-h-11 items-center text-[13px] font-medium text-[var(--brand)] transition-colors duration-hover hover:text-[var(--brand-deep)]"
          >
            全部标签
          </ReadingLink>
        </div>
        {tags.length > 0 && (
          <div className="flex flex-wrap gap-2.5">
            {tags.slice(0, 12).map((item: PublicTaxonomyCount) => {
              const active = tag === item.slug;
              return (
                <ReadingLink
                  key={item.slug}
                  href={`/tags/${item.slug}`}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "inline-block rounded-pill px-3.5 py-1.5 text-[13px] font-medium transition-colors duration-hover",
                    active
                      ? "bg-[var(--brand)] text-white"
                      : "bg-[var(--brand-tint)] text-[var(--brand-deep)] hover:opacity-85",
                  )}
                >
                  # {item.name}
                </ReadingLink>
              );
            })}
          </div>
        )}
      </div>

      <div className="mt-auto pt-6">
        <a
          href="/rss.xml"
          className="flex h-12 items-center gap-3 px-3.5 text-[15px] font-bold text-[var(--brand)] transition-colors duration-hover hover:text-[var(--brand-deep)]"
        >
          <Rss size={17} aria-hidden="true" />
          RSS 订阅
        </a>
        <div className="px-3.5 pt-1 text-[12px] text-[var(--text-muted)]">
          {brandName} · {brandDomain}
        </div>
      </div>
    </div>
  );
}

export async function BlogShell({
  children,
  category,
  tag,
  query,
  activeRoute,
}: {
  children: ReactNode;
  category?: string;
  tag?: string;
  query?: string;
  activeRoute?: "home" | "about" | "page";
}) {
  const [site, navigation, aboutSlug] = await Promise.all([
    getBlogSite(),
    getBlogNavigation(),
    getAboutSlug(),
  ]);
  const brandName = site.name;
  const brandDomain = publicOrigin().host;
  const isHomeActive =
    activeRoute === "home" ||
    (!activeRoute && !category && !tag && !query);
  const isAboutActive = activeRoute === "about";

  const mobileNavContent = (
    <MobileDrawerContent
      categories={navigation.categories}
      tags={navigation.tags}
      category={category}
      tag={tag}
      isHomeActive={isHomeActive}
      isAboutActive={isAboutActive}
      aboutSlug={aboutSlug}
      brandName={brandName}
      brandDomain={brandDomain}
    />
  );

  return (
    <div className="min-h-dvh">
      <a
        href="#main-content"
        className="sr-only z-[60] rounded-control bg-card p-4 text-[var(--brand)] shadow-card focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        跳到正文
      </a>

      {/* 桌面端顶部导航 (>= 768px) */}
      <header className="mx-auto hidden min-h-[88px] max-w-7xl items-center justify-between gap-6 px-page py-3 md:flex">
        <ReadingLink
          href="/"
          aria-label={`${brandName}首页`}
          className="flex min-w-0 flex-1 items-center gap-3"
        >
          <Image
            src={site.logo_url || "/images/brand-logo.png"}
            alt=""
            aria-hidden="true"
            width={38}
            height={38}
            unoptimized
            className="h-[38px] w-[38px] shrink-0 rounded-[10px] object-contain"
          />
          <span className="flex min-w-0 flex-col leading-tight">
            <span className="truncate font-serif text-[19px] font-bold text-[var(--text)]">
              {brandName}
            </span>
            <span className="truncate text-[12px] text-[var(--text-muted)]">
              {brandDomain}
            </span>
          </span>
        </ReadingLink>

        <DesktopPrimaryNavigation
          categories={navigation.categories}
          category={category}
          isHomeActive={isHomeActive}
          isAboutActive={isAboutActive}
          aboutSlug={aboutSlug}
        />

        <div className="flex min-w-fit flex-1 items-center justify-end gap-0 -mr-2.5">
          <SearchDialog query={query} />
          <a
            href="/rss.xml"
            aria-label="订阅 RSS"
            className="inline-flex h-11 w-10 items-center justify-center rounded-control text-[var(--text-sub)] transition-colors duration-hover hover:text-[var(--brand)]"
          >
            <Rss size={19} strokeWidth={1.9} aria-hidden="true" />
          </a>
        </div>
      </header>

      {/* 移动端顶部导航 (< 768px) */}
      <MobileTopHeader
        brandName={brandName}
        siteName={site.name}
        logoUrl={site.logo_url}
        query={query}
      >
        {mobileNavContent}
      </MobileTopHeader>

      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto w-full max-w-7xl min-w-0 px-page pb-16 pt-4 outline-none md:pt-6"
      >
        {children}
      </main>

      <footer className="mx-auto max-w-7xl px-page pb-10 text-meta text-[var(--text-muted)]">
        <div className="flex flex-col justify-between gap-2 md:flex-row md:items-center">
          <span>
            © {new Date().getFullYear()} {brandName} · {brandDomain}
          </span>
          <nav aria-label="内容索引" className="flex gap-5 text-[var(--brand)]">
            <ReadingLink className="inline-flex min-h-11 items-center hover:underline" href="/archives">文章归档</ReadingLink>
            <ReadingLink className="inline-flex min-h-11 items-center hover:underline" href="/tags">全部标签</ReadingLink>
          </nav>
          <span>近朱者赤，近墨者黑——愿与好内容同行。</span>
        </div>
      </footer>
    </div>
  );
}
