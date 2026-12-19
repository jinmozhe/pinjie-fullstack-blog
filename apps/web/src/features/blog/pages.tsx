import type {
  PublicHomePage,
  PublicPostNeighbor,
  PublicPostSummary,
  PublicTaxonomyCount,
  SiteProfileRead,
  TaxonomyKind,
} from "@pinjie/api-client";
import type { Metadata } from "next";
import Image from "next/image";
import { notFound } from "next/navigation";

import { blogAlternates, publicOrigin } from "@/lib/public-origin";
import { ArticleBody } from "./ArticleBody";
import { ArticleList } from "./ArticleList";
import { ArticlePagination } from "./ArticlePagination";
import { BlogShell } from "./BlogShell";
import { ArticleCover } from "./CoverImage";
import {
  getBlogNavigation,
  getBlogSite,
  getCategoryCrossRecommendations,
  getCategoryRelatedTags,
  getHomeTags,
  getPublicHome,
  getPublicPost,
  getPublicPosts,
  getPublicTaxonomy,
  getTagDirectory,
} from "./data";
import { ReadingLink } from "./ReadingLink";
import { SearchForm } from "./SearchForm";
import { TableOfContents } from "./TableOfContents";
import {
  estimateReadingMinutes,
  extractHeadingsAndInjectIds,
  getCategoryTheme,
} from "./theme";
import {
  formatDateIso,
  formatDateShort,
  formatPublished,
  listUrl,
  pageNumber,
  serializeJsonLd,
  type ReadingSearchParams,
} from "./urls";

function requirePage(params: ReadingSearchParams): number {
  const page = pageNumber(params.page);
  if (page === null) notFound();
  return page;
}

export async function homeMetadata(
  params: ReadingSearchParams,
): Promise<Metadata> {
  const site = await getBlogSite();
  const page = requirePage(params);
  const home = await getPublicHome({ page });
  if (page > 1 && page > home.latest.total_pages) notFound();
  return {
    title: {
      absolute:
        page === 1 ? site.title : `全部文章 · 第 ${page} 页 | ${site.name}`,
    },
    description: site.description,
    alternates: blogAlternates(listUrl("/", page)),
    openGraph: {
      title: site.title,
      description: site.description,
      url: listUrl("/", page),
      type: "website",
    },
  };
}

/** 计算首页标签展示集合：存在推荐标签时展示全部推荐公开标签，否则按排序兜底展示前 12 个。 */
export function selectHomeTags(tags: PublicTaxonomyCount[]): {
  items: PublicTaxonomyCount[];
  isFeaturedMode: boolean;
} {
  const featured = tags.filter((item) => item.is_featured === true);
  if (featured.length > 0) {
    return { items: featured, isFeaturedMode: true };
  }
  return { items: tags.slice(0, 12), isFeaturedMode: false };
}

/** 分类页右侧文章分类区块：仅展示有公开文章的分类，保留当前分类高亮以维持稳定位置。 */
export function CategorySidebarCategoriesSection({
  categories,
  currentSlug,
}: {
  categories: PublicTaxonomyCount[];
  currentSlug: string;
}) {
  const visibleCategories = categories.filter((item) => item.post_count > 0);
  if (visibleCategories.length === 0) return null;
  return (
    <section aria-label="文章分类">
      <div className="mb-3 text-[13px] font-bold tracking-[0.08em] text-[var(--text-muted)]">
        文章分类
      </div>
      <div className="divide-y divide-[var(--line)] border-t border-[var(--line)]">
        {visibleCategories.map((item) => {
          const theme = getCategoryTheme(item);
          const active = item.slug === currentSlug;
          return (
            <ReadingLink
              key={item.slug}
              href={`/categories/${item.slug}`}
              aria-current={active ? "page" : undefined}
              className={
                active
                  ? "flex min-h-11 items-center gap-2.5 py-3 text-[15px] font-bold text-[var(--brand)] transition-colors duration-hover"
                  : "flex min-h-11 items-center gap-2.5 py-3 text-[15px] text-[var(--text)] transition-colors duration-hover hover:text-[var(--brand)]"
              }
            >
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ backgroundColor: theme.graphic }}
                aria-hidden="true"
              />
              <span className="min-w-0 flex-1 truncate">{item.name}</span>
              <span
                className={
                  active
                    ? "text-[13px] font-medium text-[var(--brand)]"
                    : "text-[13px] text-[var(--text-muted)]"
                }
              >
                {item.post_count} 篇
              </span>
            </ReadingLink>
          );
        })}
      </div>
    </section>
  );
}

/** 分类页右侧相关标签区块：仅展示当前分类下关联的标签，无关联标签时隐藏。 */
export function CategoryRelatedTagsSection({
  tags,
}: {
  tags: PublicTaxonomyCount[];
}) {
  if (tags.length === 0) return null;
  return (
    <section aria-label="相关标签">
      <div className="mb-3.5 flex items-center justify-between">
        <span className="text-[13px] font-bold tracking-[0.08em] text-[var(--text-muted)]">
          相关标签
        </span>
        <ReadingLink
          href="/tags"
          className="text-[13px] font-medium text-[var(--brand)] transition-colors duration-hover hover:text-[var(--brand-deep)]"
        >
          全部标签
        </ReadingLink>
      </div>
      <div className="flex flex-wrap gap-2">
        {tags.slice(0, 12).map((item) => (
          <ReadingLink
            key={item.slug}
            href={`/tags/${item.slug}`}
            className="inline-block rounded-pill bg-[var(--brand-tint)] px-3.5 py-1.5 text-[13px] font-medium text-[var(--brand-deep)] transition-opacity duration-hover hover:opacity-85"
          >
            # {item.name}
          </ReadingLink>
        ))}
      </div>
    </section>
  );
}

/** 首页标签区块，供置顶双栏与无置顶自适应布局复用。 */
function HomeHotTagsSection({ tags }: { tags: PublicTaxonomyCount[] }) {
  const { items, isFeaturedMode } = selectHomeTags(tags);
  if (items.length === 0) return null;
  const heading = isFeaturedMode ? "推荐标签" : "热门标签";
  return (
    <section aria-label={heading}>
      <div className="mb-3.5 flex items-center justify-between">
        <span className="text-[13px] font-bold tracking-[0.08em] text-[var(--text-muted)]">
          {heading}
        </span>
        <ReadingLink
          href="/tags"
          className="text-[13px] font-medium text-[var(--brand)] transition-colors duration-hover hover:text-[var(--brand-deep)]"
        >
          全部标签
        </ReadingLink>
      </div>
      <div className="flex flex-wrap gap-2">
        {items.map((tagItem) => (
          <ReadingLink
            key={tagItem.slug}
            href={`/tags/${tagItem.slug}`}
            className="inline-block rounded-pill bg-[var(--brand-tint)] px-3.5 py-1.5 text-[13px] font-medium text-[var(--brand-deep)] transition-opacity duration-hover hover:opacity-85"
          >
            # {tagItem.name}
          </ReadingLink>
        ))}
      </div>
    </section>
  );
}

/** 分类页右侧跨栏推荐：每条标题左侧独立竖线 + 14px 紧凑柔和标题（最多两行），悬停联动变主色。 */
export function CategoryCrossRecommendationsSection({
  items,
}: {
  items: PublicPostSummary[];
}) {
  if (items.length === 0) return null;
  return (
    <section aria-label="跨栏推荐">
      <div className="mb-3 text-[13px] font-bold tracking-[0.08em] text-[var(--text-muted)]">
        跨栏推荐
      </div>
      <ul className="m-0 list-none space-y-2 p-0">
        {items.map((item) => (
          <li key={item.slug}>
            <ReadingLink
              href={`/posts/${item.slug}`}
              title={item.title}
              className="group block py-0.5"
            >
              <h2 className="min-w-0 border-l-2 border-[var(--index-blue)] pl-2.5 text-[14px] font-medium leading-[1.4] text-[var(--text-sub)] transition-colors duration-hover [overflow-wrap:anywhere] group-hover:border-[var(--brand)] group-hover:text-[var(--brand)] group-focus-visible:border-[var(--brand)] group-focus-visible:text-[var(--brand)]">
                <span className="line-clamp-2">{item.title}</span>
              </h2>
            </ReadingLink>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** 分类页右侧栏容器：移动端（< 768px）整体隐藏，平板及以上按既有布局展示。 */
export function CategorySidebar({
  categories,
  currentSlug,
  relatedTags,
  crossRecommendations,
}: {
  categories: PublicTaxonomyCount[];
  currentSlug: string;
  relatedTags: PublicTaxonomyCount[];
  crossRecommendations: PublicPostSummary[];
}) {
  const hasSidebar =
    categories.some((item) => item.post_count > 0) ||
    relatedTags.length > 0 ||
    crossRecommendations.length > 0;
  if (!hasSidebar) return null;
  return (
    <aside
      aria-label="分类侧栏"
      className="hidden min-w-0 space-y-10 md:block"
    >
      <CategorySidebarCategoriesSection
        categories={categories}
        currentSlug={currentSlug}
      />
      <CategoryRelatedTagsSection tags={relatedTags} />
      <CategoryCrossRecommendationsSection items={crossRecommendations} />
    </aside>
  );
}

/** 首页推荐文章列表，严格展示后端返回的至多 2 篇推荐文章。 */
function HomeRecommendedSection({ items }: { items: PublicPostSummary[] }) {
  if (items.length === 0) return null;
  return (
    <section aria-label="近期推荐">
      <div>
        {items.map((item, idx) => {
          const theme = getCategoryTheme(item.category);
          return (
            <article
              key={item.slug}
              className="flex gap-3.5 border-b border-[var(--line)] py-4 first:pt-0 last:border-b-0"
            >
              <span
                aria-hidden="true"
                className="font-serif text-[26px] font-bold leading-none text-[var(--index-blue)]"
              >
                0{idx + 1}
              </span>
              <div className="min-w-0 flex-1">
                {item.category && (
                  <ReadingLink
                    href={`/categories/${item.category.slug}`}
                    className="inline-block rounded-pill px-2.5 py-[3px] text-[12px] font-bold leading-none"
                    style={{
                      backgroundColor: theme.tint,
                      color: theme.text,
                    }}
                  >
                    {item.category.name}
                  </ReadingLink>
                )}
                <h2 className="mt-2 font-serif text-[16px] font-bold leading-[1.5] text-[var(--text)] [overflow-wrap:anywhere]">
                  <ReadingLink
                    href={`/posts/${item.slug}`}
                    className="transition-colors duration-hover hover:text-[var(--brand)]"
                  >
                    {item.title}
                  </ReadingLink>
                </h2>
                <time
                  dateTime={item.published_at}
                  className="mt-1 block text-[13px] text-[var(--text-muted)]"
                >
                  {formatDateShort(item.published_at)}
                </time>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}

/** 首页纯视图渲染：严格按置顶、推荐、普通三种文章类型分栏，缺位不补位，第 1 页无分页条。 */
export function HomeReadingContent({
  page,
  site,
  home,
  tags,
}: {
  page: number;
  site: { title: string; description?: string | null };
  home: PublicHomePage;
  tags: PublicTaxonomyCount[];
}) {
  const isFirstPage = page === 1;
  const pinned = isFirstPage ? (home.pinned ?? undefined) : undefined;
  const recommended = isFirstPage ? (home.recommended ?? []) : [];
  const latest = home.latest;
  const moreArticles = isFirstPage && latest.total_pages > 1 && (
    <div className="mt-8 text-center">
      <ReadingLink
        href={listUrl("/", 2)}
        className="inline-flex min-h-11 items-center rounded-control px-4 font-medium text-[var(--brand)] hover:text-[var(--brand-deep)]"
      >
        查看更多文章
      </ReadingLink>
    </div>
  );
  const hasAnyContent = Boolean(
    pinned || recommended.length > 0 || latest.items.length > 0,
  );

  if (!isFirstPage) {
    return (
      <>
        <header className="mb-8">
          <h1 className="font-serif text-article-title font-bold text-[var(--text)]">
            全部文章
          </h1>
          <div className="mt-2.5 h-[3px] w-9 rounded-sm bg-[var(--brand)]" />
        </header>
        <ArticleList data={latest} path="/" layout="grid" />
      </>
    );
  }

  if (!hasAnyContent) {
    return (
      <>
        <header className="mb-8">
          <h1 className="font-serif text-article-title font-bold text-[var(--text)]">
            {site.title}
          </h1>
          <div className="mt-2.5 h-[3px] w-9 rounded-sm bg-[var(--brand)]" />
          {site.description && (
            <p className="mt-4 max-w-[720px] text-[15px] leading-[1.7] text-[var(--text-sub)] [overflow-wrap:anywhere]">
              {site.description}
            </p>
          )}
        </header>
        <ArticleList data={latest} path="/" layout="grid" showPagination={false} />
      </>
    );
  }

  if (pinned) {
    return (
      <>
        <section
          aria-label="置顶与推荐"
          className="grid grid-cols-1 items-start gap-10 lg:grid-cols-[minmax(0,1fr)_320px] lg:gap-16"
        >
          {/* 左侧置顶大图 */}
          <article className="min-w-0">
            <ReadingLink
              href={`/posts/${pinned.slug}`}
              aria-label={`阅读：${pinned.title}`}
              className="block"
            >
              <ArticleCover
                src={pinned.cover_url}
                thumbSrc={pinned.cover_thumb_url}
                title={pinned.title}
                category={pinned.category}
                variant="featured"
                priority
              />
            </ReadingLink>
            <div className="mt-5 flex flex-wrap items-center gap-3 md:mt-6">
              {pinned.category ? (
                <ReadingLink
                  href={`/categories/${pinned.category.slug}`}
                  className="inline-block rounded-pill px-3 py-1 text-badge font-bold transition-opacity duration-hover hover:opacity-85"
                  style={{
                    backgroundColor: getCategoryTheme(pinned.category).tint,
                    color: getCategoryTheme(pinned.category).text,
                  }}
                >
                  置顶 · {pinned.category.name}
                </ReadingLink>
              ) : (
                <span className="inline-block rounded-pill bg-[var(--brand-tint)] px-3 py-1 text-badge font-bold text-[var(--brand-deep)]">
                  置顶
                </span>
              )}
              <time
                dateTime={pinned.published_at}
                className="text-meta text-[var(--text-muted)]"
              >
                {formatDateShort(pinned.published_at)}
              </time>
            </div>
            <h1 className="mt-3 font-serif text-home-title font-bold text-[var(--text)] [overflow-wrap:anywhere]">
              <ReadingLink
                href={`/posts/${pinned.slug}`}
                className="transition-colors duration-hover hover:text-[var(--brand)]"
              >
                {pinned.title}
              </ReadingLink>
            </h1>
            {pinned.summary && (
              <p className="mt-3 text-[15px] leading-[1.7] text-[var(--text-sub)] [overflow-wrap:anywhere] md:text-[16px]">
                {pinned.summary}
              </p>
            )}
          </article>

          {/* 右侧栏：推荐文章 + 热门标签 */}
          {(recommended.length > 0 || tags.length > 0) && (
            <aside className="min-w-0 space-y-10">
              <HomeRecommendedSection items={recommended} />
              <HomeHotTagsSection tags={tags} />
            </aside>
          )}
        </section>

        {latest.items.length > 0 && (
          <div className="mt-14 md:mt-16">
            <div className="mb-6">
              <h2 className="font-serif text-section font-bold text-[var(--text)]">
                最新文章
              </h2>
              <div className="mt-1.5 h-[3px] w-9 rounded-sm bg-[var(--brand)]" />
            </div>
            <ArticleList
              data={latest}
              path="/"
              layout="grid"
              showPagination={false}
              showDate={false}
            />
            {moreArticles}
          </div>
        )}
      </>
    );
  }

  // 无置顶大图：严格按状态隐藏大图位，使用站点主标题保证单 h1，并自适应排布推荐、热门标签与普通最新文章。
  return (
    <>
      <header className="mb-10">
        <h1 className="font-serif text-article-title font-bold text-[var(--text)]">
          {site.title}
        </h1>
        <div className="mt-2.5 h-[3px] w-9 rounded-sm bg-[var(--brand)]" />
        {site.description && (
          <p className="mt-4 max-w-[720px] text-[15px] leading-[1.7] text-[var(--text-sub)] [overflow-wrap:anywhere]">
            {site.description}
          </p>
        )}
      </header>

      {recommended.length > 0 ? (
        <section
          aria-label="推荐与标签"
          className="mb-14 grid grid-cols-1 items-start gap-10 lg:grid-cols-[minmax(0,1fr)_320px] lg:gap-16 md:mb-16"
        >
          <div className="min-w-0">
            <HomeRecommendedSection items={recommended} />
          </div>
          {tags.length > 0 && (
            <aside className="min-w-0">
              <HomeHotTagsSection tags={tags} />
            </aside>
          )}
        </section>
      ) : (
        tags.length > 0 && (
          <div className="mb-12">
            <HomeHotTagsSection tags={tags} />
          </div>
        )
      )}

      {latest.items.length > 0 && (
        <div>
          <div className="mb-6">
            <h2 className="font-serif text-section font-bold text-[var(--text)]">
              最新文章
            </h2>
            <div className="mt-1.5 h-[3px] w-9 rounded-sm bg-[var(--brand)]" />
          </div>
          <ArticleList
            data={latest}
            path="/"
            layout="grid"
            showPagination={false}
            showDate={false}
          />
          {moreArticles}
        </div>
      )}
    </>
  );
}

export async function HomeReadingPage({
  searchParams,
}: {
  searchParams: ReadingSearchParams;
}) {
  const page = requirePage(searchParams);
  const [site, home, tags] = await Promise.all([
    getBlogSite(),
    getPublicHome({ page }),
    page === 1 ? getHomeTags() : Promise.resolve([]),
  ]);
  if (page > 1 && page > home.latest.total_pages) notFound();

  return (
    <BlogShell activeRoute="home">
      <HomeReadingContent
        page={page}
        site={site}
        home={home}
        tags={tags}
      />
    </BlogShell>
  );
}

export async function taxonomyMetadata(
  kind: TaxonomyKind,
  slug: string,
  params: ReadingSearchParams,
): Promise<Metadata> {
  const taxonomy = await getPublicTaxonomy(kind, slug);
  const page = requirePage(params);
  const label = kind === "categories" ? "分类" : "标签";
  const data = await getPublicPosts({
    page,
    ...(kind === "categories" ? { category: slug } : { tag: slug }),
  });
  if (page > 1 && page > data.total_pages) notFound();
  const title = `${taxonomy.name} · ${label}${page > 1 ? ` · 第 ${page} 页` : ""}`;
  const description = `浏览${label}“${taxonomy.name}”下的公开文章。`;
  const url = listUrl(`/${kind}/${taxonomy.slug}`, page);
  return {
    title,
    description,
    alternates: blogAlternates(url),
    openGraph: { title, description, url, type: "website" },
  };
}

export async function TaxonomyReadingPage({
  kind,
  slug,
  searchParams,
}: {
  kind: TaxonomyKind;
  slug: string;
  searchParams: ReadingSearchParams;
}) {
  const page = requirePage(searchParams);
  const filters = kind === "categories" ? { category: slug } : { tag: slug };
  const [taxonomy, data, navigation, relatedTags, crossRecommendations] =
    await Promise.all([
      getPublicTaxonomy(kind, slug),
      getPublicPosts({ page, ...filters }),
      kind === "tags"
        ? getTagDirectory().then((tags) => ({ tags, categories: [] }))
        : getBlogNavigation(),
      kind === "categories"
        ? getCategoryRelatedTags(slug)
        : Promise.resolve<PublicTaxonomyCount[]>([]),
      kind === "categories"
        ? getCategoryCrossRecommendations(slug, 6)
        : Promise.resolve<PublicPostSummary[]>([]),
    ]);
  if (page > 1 && page > data.total_pages) notFound();

  if (kind === "categories") {
    const categoryTheme = getCategoryTheme(taxonomy);
    const hasSidebar =
      navigation.categories.some((item) => item.post_count > 0) ||
      relatedTags.length > 0 ||
      crossRecommendations.length > 0;

    return (
      <BlogShell category={slug}>
        <div
          className={
            hasSidebar
              ? "grid grid-cols-1 items-start md:gap-12 lg:grid-cols-[minmax(0,1fr)_320px] lg:gap-16"
              : "grid grid-cols-1 items-start"
          }
        >
          <div className="min-w-0">
            <header className="mb-8">
              <h1 className="font-serif text-article-title font-bold text-[var(--text)] [overflow-wrap:anywhere]">
                {taxonomy.name}
              </h1>
              <div
                className="mt-2.5 h-[3px] w-9 rounded-sm"
                style={{ backgroundColor: categoryTheme.graphic }}
              />
              <p className="mt-4 text-[15px] text-[var(--text-sub)]">
                {taxonomy.post_count > 0
                  ? `共 ${taxonomy.post_count} 篇公开文章，按首次发布时间倒序排列。`
                  : "共 0 篇公开文章，暂未发布内容。"}
              </p>
            </header>
            <ArticleList
              data={data}
              path={`/categories/${slug}`}
              filtered
              layout="rows"
              emptyTitle="该分类下暂无公开文章"
              emptyDescription="新的内容发布后会展示在这里，可以先浏览全部文章。"
              emptyActionLabel="浏览全部文章"
            />
          </div>

          <CategorySidebar
            categories={navigation.categories}
            currentSlug={slug}
            relatedTags={relatedTags}
            crossRecommendations={crossRecommendations}
          />
        </div>
      </BlogShell>
    );
  }

  // 标签页：标签云 + 当前标签归档行
  return (
    <BlogShell tag={slug}>
      <header className="mb-10">
        <h1 className="font-serif text-article-title font-bold text-[var(--text)]">
          标签归档
        </h1>
        <div className="mt-2.5 h-[3px] w-9 rounded-sm bg-[var(--brand)]" />
        {navigation.tags.length > 0 && (
          <nav aria-label="全部标签" className="mt-6 flex flex-wrap gap-2.5">
            {navigation.tags.map((item) => {
              const active = item.slug === slug;
              return (
                <ReadingLink
                  key={item.slug}
                  href={`/tags/${item.slug}`}
                  aria-current={active ? "page" : undefined}
                  className={
                    active
                      ? "inline-flex items-center gap-2 rounded-pill bg-[var(--brand)] px-[18px] py-2.5 text-[15px] font-bold text-white"
                      : "inline-flex items-center gap-2 rounded-pill bg-[var(--brand-tint)] px-[18px] py-2.5 text-[15px] font-medium text-[var(--brand-deep)] transition-opacity duration-hover hover:opacity-85"
                  }
                >
                  <span># {item.name}</span>
                  <span className="text-[12px] opacity-80">
                    {item.post_count}
                  </span>
                </ReadingLink>
              );
            })}
          </nav>
        )}
      </header>

      <section aria-label="标签文章归档">
        <div className="flex items-baseline gap-3.5 border-b border-[var(--line)] pb-4">
          <h2 className="font-serif text-[26px] font-bold text-[var(--text)] [overflow-wrap:anywhere]">
            # {taxonomy.name}
          </h2>
          <span className="text-[14px] text-[var(--text-muted)]">
            {data.total} 篇文章
          </span>
        </div>

        {data.items.length > 0 ? (
          <div>
            {data.items.map((post) => {
              const theme = getCategoryTheme(post.category);
              return (
                <article
                  key={post.slug}
                  className="grid grid-cols-1 items-center gap-2 border-b border-[var(--line)] py-[18px] sm:grid-cols-[120px_minmax(0,1fr)_auto] sm:gap-4"
                >
                  <time
                    dateTime={post.published_at}
                    className="text-[14px] text-[var(--text-muted)]"
                  >
                    {formatDateIso(post.published_at)}
                  </time>
                  <h3 className="min-w-0 font-serif text-[18px] font-bold text-[var(--text)] [overflow-wrap:anywhere]">
                    <ReadingLink
                      href={`/posts/${post.slug}`}
                      className="transition-colors duration-hover hover:text-[var(--brand)]"
                    >
                      {post.title}
                    </ReadingLink>
                  </h3>
                  {post.category && (
                    <ReadingLink
                      href={`/categories/${post.category.slug}`}
                      className="inline-block w-fit rounded-pill px-2.5 py-[3px] text-[12px] font-bold leading-none"
                      style={{ backgroundColor: theme.tint, color: theme.text }}
                    >
                      {post.category.name}
                    </ReadingLink>
                  )}
                </article>
              );
            })}
          </div>
        ) : (
          <p className="py-12 text-[15px] text-[var(--text-sub)]">
            该标签下暂无公开文章。
          </p>
        )}

        <ArticlePagination
          page={data.page}
          totalPages={data.total_pages}
          path={`/tags/${slug}`}
        />
      </section>
    </BlogShell>
  );
}

export async function tagsIndexMetadata(
  params: ReadingSearchParams,
): Promise<Metadata> {
  const page = requirePage(params);
  const latest = await getPublicPosts({ page, page_size: 12 });
  if (page > 1 && page > latest.total_pages) notFound();
  const title = page > 1 ? `全部标签 · 第 ${page} 页` : "全部标签";
  const description = "按主题标签浏览公开文章。";
  const url = listUrl("/tags", page);
  return {
    title,
    description,
    alternates: blogAlternates(url),
    openGraph: { title, description, url, type: "website" },
  };
}

export async function TagsIndexReadingPage({
  searchParams,
}: {
  searchParams: ReadingSearchParams;
}) {
  const page = requirePage(searchParams);
  const [tags, latest] = await Promise.all([
    getTagDirectory(),
    getPublicPosts({ page, page_size: 12 }),
  ]);
  if (page > 1 && page > latest.total_pages) notFound();

  return (
    <BlogShell>
      <header className="mb-10">
        <h1 className="font-serif text-article-title font-bold text-[var(--text)]">
          全部标签
        </h1>
        <div className="mt-2.5 h-[3px] w-9 rounded-sm bg-[var(--brand)]" />
        <p className="mt-4 text-[15px] text-[var(--text-sub)]">
          按主题探索公开文章。
        </p>
      </header>

      {tags.length > 0 ? (
        <nav
          aria-label="全部标签"
          className="mb-14 flex flex-wrap gap-2.5"
        >
          {tags.map((item) => (
            <ReadingLink
              key={item.slug}
              href={`/tags/${item.slug}`}
              className="inline-flex items-center gap-2 rounded-pill bg-[var(--brand-tint)] px-[18px] py-2.5 text-[15px] font-medium text-[var(--brand-deep)] transition-opacity duration-hover hover:opacity-85"
            >
              <span># {item.name}</span>
              <span className="text-[12px] opacity-80">{item.post_count}</span>
            </ReadingLink>
          ))}
        </nav>
      ) : (
        <p className="mb-12 text-[15px] text-[var(--text-sub)]">
          暂无公开标签。
        </p>
      )}

      {latest.items.length > 0 && (
        <section aria-label="近期文章">
          <h2 className="mb-6 font-serif text-[24px] font-bold text-[var(--text)]">
            最新文章
          </h2>
          <ArticleList data={latest} path="/tags" layout="grid" />
        </section>
      )}
    </BlogShell>
  );
}

export async function SearchReadingPage({
  searchParams,
}: {
  searchParams: ReadingSearchParams;
}) {
  const query = typeof searchParams.q === "string" ? searchParams.q.trim() : "";
  if (query.length > 100 || Array.isArray(searchParams.q))
    return (
      <BlogShell>
        <h1 className="mb-6 font-serif text-[32px] font-bold md:text-[40px]">
          搜索文章
        </h1>
        <p role="alert" className="mb-6 text-error-foreground">
          请输入一个不超过 100 个字符的关键词。
        </p>
        <div className="max-w-[480px]">
          <SearchForm query={query.slice(0, 100)} />
        </div>
      </BlogShell>
    );
  const page = requirePage(searchParams);
  if (!query)
    return (
      <BlogShell>
        <h1 className="mb-4 font-serif text-[32px] font-bold md:text-[40px]">
          搜索文章
        </h1>
        <p className="mb-8 text-[15px] text-[var(--text-sub)]">
          输入关键词，搜索文章标题和摘要。
        </p>
        <div className="max-w-[480px]">
          <SearchForm />
        </div>
      </BlogShell>
    );
  const data = await getPublicPosts({ page, q: query });
  if (page > 1 && page > data.total_pages) notFound();
  return (
    <BlogShell query={query}>
      <header className="mb-8">
        <p className="mb-2 text-[13px] font-bold tracking-[0.08em] text-[var(--text-muted)]">
          标题与摘要搜索
        </p>
        <h1 className="font-serif text-[32px] font-bold [overflow-wrap:anywhere] md:text-[40px]">
          “{query}”的搜索结果
        </h1>
        <div className="mt-4 flex flex-wrap items-center gap-4">
          <div className="w-full max-w-[420px]">
            <SearchForm query={query} />
          </div>
          <ReadingLink
            href="/"
            className="inline-flex min-h-11 items-center text-[14px] font-bold text-[var(--brand)] transition-colors duration-hover hover:text-[var(--brand-deep)]"
          >
            清除搜索
          </ReadingLink>
        </div>
      </header>
      <ArticleList data={data} path="/search" query={query} filtered />
    </BlogShell>
  );
}

export async function articleMetadata(slug: string): Promise<Metadata> {
  const [post, site] = await Promise.all([getPublicPost(slug), getBlogSite()]);
  const author = publicAuthor(site);
  return {
    title: post.title,
    description: post.summary,
    ...(author ? { authors: [{ name: author.name, url: author.url }] } : {}),
    alternates: blogAlternates(`/posts/${post.slug}`),
    openGraph: {
      type: "article",
      title: post.title,
      description: post.summary,
      url: `/posts/${post.slug}`,
      publishedTime: post.published_at,
      modifiedTime: post.updated_at,
      ...(author ? { authors: [author.url] } : {}),
      ...(post.category ? { section: post.category.name } : {}),
      tags: post.tags.map((tag) => tag.name),
      ...(post.cover_url ? { images: [{ url: post.cover_url }] } : {}),
    },
  };
}

export function publicAuthor(site: SiteProfileRead) {
  const author = site.author;
  if (!author) return null;
  const url = new URL("/about", publicOrigin()).href;
  return {
    "@type": "Person",
    "@id": `${url}#author`,
    name: author.name,
    url,
    ...(author.bio ? { description: author.bio } : {}),
    ...(author.expertise ? { knowsAbout: author.expertise } : {}),
    ...(author.use_site_logo && site.logo_url
      ? { image: new URL(site.logo_url, url).href }
      : {}),
  };
}

export function ArticleByline({
  authorName,
  post,
  readingMinutes,
}: {
  authorName?: string;
  post: Pick<PublicPostSummary, "published_at" | "updated_at">;
  readingMinutes: number;
}) {
  const updated = Date.parse(post.updated_at) > Date.parse(post.published_at);
  return (
    <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-meta text-[var(--text-muted)]">
      {authorName && (
        <ReadingLink
          href="/about"
          rel="author"
          className="inline-flex min-h-11 min-w-10 max-w-full items-center font-medium text-[var(--brand)] [overflow-wrap:anywhere] hover:text-[var(--brand-deep)]"
        >
          {authorName}
        </ReadingLink>
      )}
      <time dateTime={post.published_at}>发布于 {formatPublished(post.published_at)}</time>
      {updated && (
        <time dateTime={post.updated_at}>
          更新于 {formatPublished(post.updated_at)}{" "}
          {new Intl.DateTimeFormat("zh-CN", {
            timeZone: "Asia/Shanghai",
            hour: "2-digit",
            minute: "2-digit",
            hourCycle: "h23",
          }).format(new Date(post.updated_at))}
        </time>
      )}
      <span>{readingMinutes} 分钟阅读</span>
    </div>
  );
}

/** 文章详情页相邻文章导航，采用左右两列与最多两行标题排布，直接消费后端返回的同分类（无分类回退全站）相邻结果。 */
export function ArticleAdjacentNav({
  prevPost,
  nextPost,
}: {
  prevPost?: PublicPostNeighbor | null;
  nextPost?: PublicPostNeighbor | null;
}) {
  if (!prevPost && !nextPost) return null;
  return (
    <nav
      aria-label="相邻文章"
      className="mt-10 grid grid-cols-1 gap-5 border-y border-[var(--line)] py-5 sm:grid-cols-2 sm:gap-8 sm:py-6"
    >
      <div className={prevPost ? "min-w-0" : "hidden sm:block"}>
        {prevPost && (
          <ReadingLink
            href={`/posts/${prevPost.slug}`}
            title={prevPost.title}
            className="group block"
          >
            <div className="text-[13px] text-[var(--text-muted)]">
              ← 上一篇
            </div>
            <div className="mt-1.5 text-[15px] font-medium leading-[1.5] text-[var(--text-sub)] transition-colors duration-hover group-hover:text-[var(--brand)] [overflow-wrap:anywhere]">
              <span className="line-clamp-2">{prevPost.title}</span>
            </div>
          </ReadingLink>
        )}
      </div>
      {nextPost && (
        <div className="min-w-0 sm:text-right">
          <ReadingLink
            href={`/posts/${nextPost.slug}`}
            title={nextPost.title}
            className="group block"
          >
            <div className="text-[13px] text-[var(--text-muted)]">
              下一篇 →
            </div>
            <div className="mt-1.5 text-[15px] font-medium leading-[1.5] text-[var(--text-sub)] transition-colors duration-hover group-hover:text-[var(--brand)] [overflow-wrap:anywhere]">
              <span className="line-clamp-2">{nextPost.title}</span>
            </div>
          </ReadingLink>
        </div>
      )}
    </nav>
  );
}

/** 文章详情页右侧目录下方同类文章：每项左侧独立竖线 + 14px 紧凑柔和标题（最多两行），无分类回退“更多文章”。 */
export function ArticleSidebarPostsSection({
  posts,
  hasCategory,
}: {
  posts: PublicPostNeighbor[];
  hasCategory: boolean;
}) {
  if (posts.length === 0) return null;
  const heading = hasCategory ? "同类文章" : "更多文章";
  return (
    <section aria-label={heading} className="px-1">
      <div className="mb-3 text-[13px] font-bold tracking-[0.08em] text-[var(--text-muted)]">
        {heading}
      </div>
      <ul className="m-0 list-none space-y-2 p-0">
        {posts.map((item) => (
          <li key={item.slug}>
            <ReadingLink
              href={`/posts/${item.slug}`}
              title={item.title}
              className="group block py-0.5"
            >
              <h2 className="min-w-0 border-l-2 border-[var(--index-blue)] pl-2.5 text-[14px] font-medium leading-[1.4] text-[var(--text-sub)] transition-colors duration-hover [overflow-wrap:anywhere] group-hover:border-[var(--brand)] group-hover:text-[var(--brand)] group-focus-visible:border-[var(--brand)] group-focus-visible:text-[var(--brand)]">
                <span className="line-clamp-2">{item.title}</span>
              </h2>
            </ReadingLink>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** 文章详情页底部相关阅读区块，直接消费后端按标签、分类、全站兜底且优先去重计算的结果。 */
export function ArticleRelatedPostsSection({
  posts,
}: {
  posts: PublicPostSummary[];
}) {
  if (posts.length === 0) return null;
  return (
    <section
      aria-label="相关阅读"
      className="mx-auto mt-16 max-w-[1032px] md:mt-[72px]"
    >
      <h2 className="mb-6 font-serif text-[24px] font-bold text-[var(--text)]">
        相关阅读
      </h2>
      <div className="grid grid-cols-1 gap-8 md:grid-cols-3">
        {posts.map((item) => (
          <article key={item.slug} className="min-w-0">
            <ReadingLink
              href={`/posts/${item.slug}`}
              aria-label={`阅读：${item.title}`}
              className="block"
            >
              <ArticleCover
                src={item.cover_url}
                thumbSrc={item.cover_thumb_url}
                title={item.title}
                category={item.category}
                variant="related"
              />
            </ReadingLink>
            <h3 className="mt-3.5 font-serif text-related-title font-bold text-[var(--text)] [overflow-wrap:anywhere]">
              <ReadingLink
                href={`/posts/${item.slug}`}
                className="transition-colors duration-hover hover:text-[var(--brand)]"
              >
                {item.title}
              </ReadingLink>
            </h3>
            <time
              dateTime={item.published_at}
              className="mt-1.5 block text-[13px] text-[var(--text-muted)]"
            >
              {formatDateIso(item.published_at)}
            </time>
          </article>
        ))}
      </div>
    </section>
  );
}

export async function ArticleReadingPage({ slug }: { slug: string }) {
  const [post, site] = await Promise.all([getPublicPost(slug), getBlogSite()]);

  const { html: processedHtml, headings } = extractHeadingsAndInjectIds(
    post.html,
  );
  const readingMinutes = estimateReadingMinutes(post.html);
  const categoryTheme = getCategoryTheme(post.category);
  const prevPost = post.prev_post ?? null;
  const nextPost = post.next_post ?? null;
  const relatedPosts = post.related_posts ?? [];
  const sidebarPosts = post.sidebar_posts ?? [];

  const url = new URL(`/posts/${post.slug}`, publicOrigin()).href;
  const author = publicAuthor(site);
  const structuredData = {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: post.title,
    description: post.summary,
    datePublished: post.published_at,
    dateModified: post.updated_at,
    mainEntityOfPage: url,
    url,
    isPartOf: { "@type": "Blog", name: site.name, url: publicOrigin().origin },
    ...(author ? { author, publisher: { "@id": author["@id"] } } : {}),
    ...(post.category ? { articleSection: post.category.name } : {}),
    ...(post.tags.length ? { keywords: post.tags.map((tag) => tag.name) } : {}),
    ...(post.cover_url
      ? { image: new URL(post.cover_url, publicOrigin()).href }
      : {}),
  };

  return (
    <BlogShell category={post.category?.slug}>
      <div className="mx-auto grid max-w-[1032px] grid-cols-1 items-start gap-12 xl:grid-cols-[minmax(0,720px)_240px] xl:gap-[72px]">
        <article className="min-w-0">
          {/* 面包屑 */}
          <nav
            aria-label="面包屑"
            className="mb-6 flex flex-wrap items-center gap-2 text-[13px] text-[var(--text-muted)]"
          >
            <ReadingLink
              href="/"
              className="transition-colors duration-hover hover:text-[var(--brand)]"
            >
              首页
            </ReadingLink>
            {post.category && (
              <>
                <span aria-hidden="true">/</span>
                <ReadingLink
                  href={`/categories/${post.category.slug}`}
                  className="transition-colors duration-hover hover:text-[var(--brand)]"
                >
                  {post.category.name}
                </ReadingLink>
              </>
            )}
            <span aria-hidden="true">/</span>
            <span className="truncate text-[var(--text-sub)]">{post.title}</span>
          </nav>

          <header className="mb-8">
            {post.category && (
              <ReadingLink
                href={`/categories/${post.category.slug}`}
                className="mb-4 inline-block rounded-pill px-3 py-1 text-[12px] font-bold leading-none transition-opacity duration-hover hover:opacity-85"
                style={{
                  backgroundColor: categoryTheme.tint,
                  color: categoryTheme.text,
                }}
              >
                {post.category.name}
              </ReadingLink>
            )}
            <h1 className="font-serif text-article-title font-bold text-[var(--text)] [overflow-wrap:anywhere]">
              {post.title}
            </h1>
            <ArticleByline authorName={author?.name} post={post} readingMinutes={readingMinutes} />
          </header>

          {post.cover_url && (
            <div className="mb-10">
              <ArticleCover
                src={post.cover_url}
                thumbSrc={post.cover_thumb_url}
                title={post.title}
                category={post.category}
                variant="featured"
                priority
              />
            </div>
          )}

          <ArticleBody html={processedHtml} />

          {post.tags.length > 0 && (
            <ul aria-label="文章标签" className="mt-10 flex flex-wrap gap-2">
              {post.tags.map((item) => (
                <li key={item.slug}>
                  <ReadingLink
                    href={`/tags/${item.slug}`}
                    className="inline-block rounded-pill bg-[var(--brand-tint)] px-3.5 py-1.5 text-[13px] font-medium text-[var(--brand-deep)] transition-opacity duration-hover hover:opacity-85"
                  >
                    # {item.name}
                  </ReadingLink>
                </li>
              ))}
            </ul>
          )}

          <ArticleAdjacentNav prevPost={prevPost} nextPost={nextPost} />
        </article>

        {/* 右侧栏随正文列拉伸高度，目录与同类文章共用外层 sticky 容器持续吸顶；目录较长时内部独立滚动 */}
        <aside className="hidden xl:block xl:self-stretch">
          {(headings.length > 0 || sidebarPosts.length > 0) && (
            <div className="sticky top-8 space-y-8">
              <TableOfContents
                headings={headings}
                hasSiblings={sidebarPosts.length > 0}
                sticky={false}
              />
              <ArticleSidebarPostsSection
                posts={sidebarPosts}
                hasCategory={Boolean(post.category)}
              />
            </div>
          )}
        </aside>
      </div>

      <ArticleRelatedPostsSection posts={relatedPosts} />

      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(structuredData) }}
      />
    </BlogShell>
  );
}

export async function AboutReadingPage() {
  const [site, navigation] = await Promise.all([
    getBlogSite(),
    getBlogNavigation(),
  ]);
  const author = publicAuthor(site);

  return (
    <BlogShell activeRoute="about">
      <div className="mx-auto max-w-[920px] py-4 md:py-8">
        <header id={author ? "author" : undefined} className="flex flex-col items-start gap-6 sm:flex-row sm:items-center">
          {author?.image ? (
            <Image
              src={author.image}
              alt=""
              width={80}
              height={80}
              unoptimized
              className="h-20 w-20 shrink-0 rounded-full object-cover"
            />
          ) : (
            <div
              aria-hidden="true"
              className="flex h-20 w-20 shrink-0 items-center justify-center rounded-full bg-[var(--brand-tint)] font-serif text-[34px] font-bold text-[var(--brand)]"
            >
              墨
            </div>
          )}
          <div className="min-w-0">
            <h1 className="font-serif text-article-title font-bold text-[var(--text)] [overflow-wrap:anywhere]">
              {author?.name ?? site.name}
            </h1>
            <p className="mt-3 max-w-[640px] text-[16px] leading-[1.7] text-[var(--text-sub)] [overflow-wrap:anywhere]">
              {author?.description || site.description || "记录工程实践、独立开发思考与慢下来的日常。"}
            </p>
            {author?.knowsAbout && (
              <p className="mt-2 text-summary text-[var(--text-sub)] [overflow-wrap:anywhere]">
                专业领域包括{author.knowsAbout}
              </p>
            )}
          </div>
        </header>
        {author && (
          <script
            type="application/ld+json"
            dangerouslySetInnerHTML={{
              __html: serializeJsonLd({
                "@context": "https://schema.org",
                "@type": "ProfilePage",
                url: author.url,
                mainEntity: author,
              }),
            }}
          />
        )}

        {navigation.categories.length > 0 && (
          <section aria-label="写作方向" className="mt-14">
            <div className="mb-5 text-[13px] font-bold tracking-[0.08em] text-[var(--text-muted)]">
              写作方向
            </div>
            <div className="grid grid-cols-1 gap-8 md:grid-cols-3">
              {navigation.categories.slice(0, 3).map((cat) => {
                const theme = getCategoryTheme(cat);
                return (
                  <div key={cat.slug}>
                    <div
                      className="h-[3px] w-9 rounded-sm"
                      style={{ backgroundColor: theme.graphic }}
                    />
                    <h2 className="mt-3.5 font-serif text-[20px] font-bold text-[var(--text)]">
                      <ReadingLink
                        href={`/categories/${cat.slug}`}
                        className="transition-colors duration-hover hover:text-[var(--brand)]"
                      >
                        {cat.name}
                      </ReadingLink>
                    </h2>
                    <p className="mt-2 text-[14px] text-[var(--text-sub)]">
                      当前收录 {cat.post_count} 篇公开文章。
                    </p>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        <section
          aria-label="标签与订阅"
          className="mt-14 grid grid-cols-1 items-start gap-12 md:grid-cols-2 md:gap-16"
        >
          <div>
            <div className="mb-3.5 text-[13px] font-bold tracking-[0.08em] text-[var(--text-muted)]">
              常写主题
            </div>
            {navigation.tags.length > 0 ? (
              <div className="flex flex-wrap gap-2.5">
                {navigation.tags.slice(0, 15).map((tagItem) => (
                  <ReadingLink
                    key={tagItem.slug}
                    href={`/tags/${tagItem.slug}`}
                    className="rounded-pill bg-[var(--chip-neutral)] px-3.5 py-1.5 text-[13px] text-[var(--text-sub)] transition-colors duration-hover hover:text-[var(--brand)]"
                  >
                    {tagItem.name}
                  </ReadingLink>
                ))}
              </div>
            ) : (
              <p className="text-[14px] text-[var(--text-sub)]">
                随着文章发布持续积累。
              </p>
            )}
          </div>

          <div>
            <div className="mb-3.5 text-[13px] font-bold tracking-[0.08em] text-[var(--text-muted)]">
              浏览与订阅
            </div>
            <div className="divide-y divide-[var(--line)] border-t border-[var(--line)]">
              <ReadingLink
                href="/"
                className="flex min-h-11 items-center justify-between py-3 text-[15px]"
              >
                <span className="font-bold text-[var(--brand)]">全部文章</span>
                <span className="text-[13px] text-[var(--text-muted)]">
                  首页与最新列表
                </span>
              </ReadingLink>
              <ReadingLink
                href="/tags"
                className="flex min-h-11 items-center justify-between py-3 text-[15px]"
              >
                <span className="font-bold text-[var(--brand)]">标签归档</span>
                <span className="text-[13px] text-[var(--text-muted)]">
                  按主题索引文章
                </span>
              </ReadingLink>
              <a
                href="/rss.xml"
                className="flex min-h-11 items-center justify-between py-3 text-[15px]"
              >
                <span className="font-bold text-[var(--brand)]">RSS 订阅</span>
                <span className="text-[13px] text-[var(--text-muted)]">
                  订阅全站文章更新
                </span>
              </a>
            </div>
          </div>
        </section>
      </div>
    </BlogShell>
  );
}
