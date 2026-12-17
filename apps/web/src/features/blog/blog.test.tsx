import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { ArticleCard } from "./ArticleCard";
import { ArticleListRow } from "./ArticleListRow";
import { ArticlePagination } from "./ArticlePagination";
import { ArticleCover } from "./CoverImage";
import { MobileNavigation } from "./MobileNavigation";
import { Navigation } from "./Navigation";
import {
  ArticleAdjacentNav,
  ArticleRelatedPostsSection,
  CategoryRelatedTagsSection,
  HomeReadingContent,
  selectHomeTags,
} from "./pages";
import { ReadingLink } from "./ReadingLink";
import { formatPublished, listUrl, pageNumber, serializeJsonLd } from "./urls";

describe("公开阅读组件", () => {
  it("keeps title, taxonomy links and a missing cover independent", () => {
    const { container } = render(
      <ArticleCard
        post={{
          title: "很长的文章标题",
          slug: "article",
          summary: "摘要",
          category: { name: "分类", slug: "category" },
          tags: [{ name: "标签", slug: "tag" }],
          cover_url: null,
          cover_thumb_url: null,
          published_at: "2026-09-10T18:00:00Z",
          updated_at: "2026-09-10T18:00:00Z",
        }}
      />,
    );
    expect(
      screen.getByRole("link", { name: "很长的文章标题" }),
    ).toHaveAttribute("href", "/posts/article");
    expect(screen.getByRole("link", { name: "分类" })).toHaveAttribute(
      "href",
      "/categories/category",
    );
    expect(screen.getByRole("link", { name: "标签" })).toHaveAttribute(
      "href",
      "/tags/tag",
    );
    expect(container.querySelector("a a, a button")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText("2026年9月11日")).toBeVisible();
  });

  it("hides the publish date when showDate is false", () => {
    const { container } = render(
      <ArticleCard
        showDate={false}
        post={{
          title: "首页最新文章",
          slug: "latest-article",
          summary: "摘要",
          category: { name: "分类", slug: "category" },
          tags: [],
          cover_url: null,
          cover_thumb_url: null,
          published_at: "2026-09-10T18:00:00Z",
          updated_at: "2026-09-10T18:00:00Z",
        }}
      />,
    );
    expect(container.querySelector("time")).toBeNull();
    expect(screen.queryByText("2026年9月11日")).toBeNull();
  });

  it("reserves fixed heights for title and summary even when summary is empty", () => {
    const { container } = render(
      <ArticleCard
        post={{
          title: "短标题",
          slug: "short-title",
          summary: "",
          category: null,
          tags: [],
          cover_url: null,
          cover_thumb_url: null,
          published_at: "2026-09-10T18:00:00Z",
          updated_at: "2026-09-10T18:00:00Z",
        }}
      />,
    );
    const heading = screen.getByRole("heading", { level: 2 });
    const titleLink = screen.getByRole("link", { name: "短标题" });
    expect(heading).toHaveClass("min-h-[3em]");
    expect(titleLink).toHaveClass("line-clamp-2");
    expect(container.querySelector("p")).toBeNull();
    expect(container.querySelector(".min-h-\\[5\\.1em\\]")).not.toBeNull();
  });

  it("applies the explicit category color_theme to both category and tag badges", () => {
    render(
      <ArticleCard
        post={{
          title: "配色测试文章",
          slug: "theme-article",
          summary: "摘要内容",
          category: {
            name: "AI 与技术",
            slug: "ai-tech",
            color_theme: "amber_ochre",
          },
          tags: [{ name: "配色", slug: "palette" }],
          cover_url: null,
          cover_thumb_url: null,
          published_at: "2026-09-10T18:00:00Z",
          updated_at: "2026-09-10T18:00:00Z",
        }}
      />,
    );
    expect(screen.getByRole("link", { name: "AI 与技术" })).toHaveStyle({
      backgroundColor: "#F9F0DD",
      color: "#7A4A16",
    });
    expect(screen.getByRole("link", { name: "配色" })).toHaveStyle({
      backgroundColor: "#F9F0DD",
      color: "#7A4A16",
    });
  });

  it("uses thumbnail on cards and responsive picture source on featured covers", () => {
    const { container: cardContainer } = render(
      <ArticleCard
        post={{
          title: "封面文章",
          slug: "cover-article",
          summary: "摘要",
          category: { name: "分类", slug: "category" },
          tags: [],
          cover_url: "/static/uploads/article/20261215/cover.webp",
          cover_thumb_url: "/static/uploads/article/20261215/cover_thumb.webp",
          published_at: "2026-09-10T18:00:00Z",
          updated_at: "2026-09-10T18:00:00Z",
        }}
      />,
    );
    const cardImage = cardContainer.querySelector("img");
    expect(cardImage).toHaveAttribute(
      "src",
      "/static/uploads/article/20261215/cover_thumb.webp",
    );
    expect(cardImage).toHaveAttribute("loading", "lazy");

    const { container: featuredContainer } = render(
      <ArticleCover
        src="/static/uploads/article/20261215/cover.webp"
        thumbSrc="/static/uploads/article/20261215/cover_thumb.webp"
        title="封面文章"
        variant="featured"
        priority
      />,
    );
    const source = featuredContainer.querySelector("picture > source");
    expect(source).toHaveAttribute("media", "(max-width: 767px)");
    expect(source).toHaveAttribute(
      "srcset",
      "/static/uploads/article/20261215/cover_thumb.webp",
    );
    const featuredImage = featuredContainer.querySelector("picture > img");
    expect(featuredImage).toHaveAttribute(
      "src",
      "/static/uploads/article/20261215/cover.webp",
    );
    expect(featuredImage).toHaveAttribute("loading", "eager");
  });

  it("aligns category list rows at top with a 280px 2.35:1 cover and clamped text", () => {
    const { container } = render(
      <ArticleListRow
        post={{
          title: "分类列表文章标题",
          slug: "category-row-article",
          summary: "分类列表摘要内容",
          category: { name: "AI 与技术", slug: "ai-tech" },
          tags: [],
          cover_url: "/static/uploads/article/20261215/cover.webp",
          cover_thumb_url: "/static/uploads/article/20261215/cover_thumb.webp",
          published_at: "2026-09-10T18:00:00Z",
          updated_at: "2026-09-10T18:00:00Z",
        }}
      />,
    );
    const article = container.querySelector("article");
    const coverBox = container.querySelector(".aspect-\\[2\\.35\\/1\\]");
    const titleLink = screen.getByRole("link", { name: "分类列表文章标题" });
    const summary = screen.getByText("分类列表摘要内容");

    expect(article).toHaveClass("md:items-start");
    expect(coverBox).toHaveClass("md:w-[280px]");
    expect(titleLink).toHaveClass("line-clamp-2");
    expect(summary).toHaveClass("line-clamp-2", "text-summary");
  });

  it("retains all tags and the submitted search term", () => {
    render(
      <Navigation
        categories={[]}
        tags={[{ name: "中文标签", slug: "chinese", post_count: 1 }]}
        tag="chinese"
        query="搜索词"
      />,
    );
    expect(screen.getByRole("searchbox")).toHaveValue("搜索词");
    expect(screen.getByRole("link", { name: "中文标签" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("navigation", { name: "全部标签" })).toBeVisible();
  });

  it("keeps queries when paging and disables unavailable previous navigation", () => {
    render(
      <ArticlePagination
        page={1}
        totalPages={3}
        path="/search"
        query="中文 & 空格"
      />,
    );
    expect(screen.queryByRole("link", { name: "上一页" })).toBeNull();
    const url = new URL(
      screen.getByRole("link", { name: "下一页" }).getAttribute("href") ?? "",
      "http://localhost",
    );
    expect(url.searchParams.get("q")).toBe("中文 & 空格");
    expect(url.searchParams.get("page")).toBe("2");
  });

  it("names the mobile dialog, closes on Escape and restores focus", async () => {
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    }));
    try {
      const user = userEvent.setup();
      render(
        <MobileNavigation name="测试博客">
          <ReadingLink href="/">全部文章</ReadingLink>
        </MobileNavigation>,
      );
      const trigger = screen.getByRole("button", { name: "打开导航" });
      await user.click(trigger);
      expect(screen.getByRole("dialog", { name: "测试博客" })).toBeVisible();
      await user.keyboard("{Escape}");
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(trigger).toHaveFocus();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("阅读地址与安全元信息", () => {
  it("rejects invalid pages instead of silently changing the requested page", () => {
    expect(pageNumber(undefined)).toBe(1);
    for (const value of ["0", "-1", "1.2", "01", "1000001", ["1", "2"]])
      expect(pageNumber(value)).toBeNull();
    expect(listUrl("/categories/python", 1)).toBe("/categories/python");
  });
  it("escapes script closing tags without corrupting structured data", () => {
    const original = { headline: "</script><script>alert(1)</script>\u2028" };
    const encoded = serializeJsonLd(original);
    expect(encoded).not.toContain("<");
    expect(JSON.parse(encoded)).toEqual(original);
  });
  it("uses the Shanghai calendar date", () => {
    expect(formatPublished("2026-09-10T18:00:00Z")).toBe("2026年9月11日");
  });
});

describe("首页按文章类型分栏展示", () => {
  const sample = (
    slug: string,
    title: string,
    post_type: "normal" | "pinned" | "recommended",
  ) => ({
    title,
    slug,
    summary: `${title}摘要`,
    post_type,
    category: { name: "AI 与技术", slug: "ai-tech" },
    tags: [],
    cover_url: null,
    cover_thumb_url: null,
    published_at: "2026-12-16T08:00:00Z",
    updated_at: "2026-12-16T08:00:00Z",
  });

  it("renders pinned featured post, recommended list and normal latest without pagination on page 1", () => {
    render(
      <HomeReadingContent
        page={1}
        site={{ title: "近墨者", description: "个人博客" }}
        tags={[{ name: "Next.js", slug: "nextjs", post_count: 2 }]}
        home={{
          pinned: sample("top-post", "置顶头条", "pinned"),
          recommended: [
            sample("rec-1", "推荐一", "recommended"),
            sample("rec-2", "推荐二", "recommended"),
          ],
          latest: {
            items: [sample("normal-1", "普通最新文章", "normal")],
            page: 1,
            page_size: 9,
            total: 25,
            total_pages: 3,
          },
        }}
      />,
    );
    expect(screen.getByRole("heading", { level: 1, name: "置顶头条" })).toBeVisible();
    expect(screen.getByText("置顶 · AI 与技术")).toBeVisible();
    expect(screen.getByRole("link", { name: "推荐一" })).toBeVisible();
    expect(screen.getByRole("link", { name: "推荐二" })).toBeVisible();
    expect(screen.getByRole("link", { name: "普通最新文章" })).toBeVisible();
    expect(screen.queryByRole("link", { name: "下一页" })).toBeNull();
  });

  it("strictly hides pinned hero and recommended list when absent without fallback", () => {
    render(
      <HomeReadingContent
        page={1}
        site={{ title: "近墨者", description: "个人博客" }}
        tags={[]}
        home={{
          pinned: null,
          recommended: [],
          latest: {
            items: [sample("normal-only", "仅普通文章", "normal")],
            page: 1,
            page_size: 9,
            total: 1,
            total_pages: 1,
          },
        }}
      />,
    );
    expect(screen.getByRole("heading", { level: 1, name: "近墨者" })).toBeVisible();
    expect(screen.queryByLabelText("置顶与推荐")).toBeNull();
    expect(screen.queryByLabelText("近期推荐")).toBeNull();
    expect(screen.getByRole("link", { name: "仅普通文章" })).toBeVisible();
  });

  it("prioritizes all featured tags on home without truncation and falls back to top 12 when none featured", () => {
    const featuredTags = Array.from({ length: 14 }, (_, idx) => ({
      name: `推荐${idx + 1}`,
      slug: `featured-${idx + 1}`,
      sort_order: idx,
      is_featured: true,
      post_count: 1,
    }));
    const normalTag = {
      name: "普通标签",
      slug: "normal-tag",
      sort_order: -1,
      is_featured: false,
      post_count: 5,
    };
    const featuredResult = selectHomeTags([normalTag, ...featuredTags]);
    expect(featuredResult.isFeaturedMode).toBe(true);
    expect(featuredResult.items).toHaveLength(14);
    expect(featuredResult.items.some((item) => item.slug === "normal-tag")).toBe(
      false,
    );

    const fallbackTags = Array.from({ length: 15 }, (_, idx) => ({
      name: `标签${idx + 1}`,
      slug: `tag-${idx + 1}`,
      sort_order: idx,
      is_featured: false,
      post_count: 1,
    }));
    const fallbackResult = selectHomeTags(fallbackTags);
    expect(fallbackResult.isFeaturedMode).toBe(false);
    expect(fallbackResult.items).toHaveLength(12);
    expect(fallbackResult.items[0]?.slug).toBe("tag-1");

    render(
      <HomeReadingContent
        page={1}
        site={{ title: "近墨者", description: "个人博客" }}
        tags={[normalTag, ...featuredTags.slice(0, 2)]}
        home={{
          pinned: sample("top-post", "置顶头条", "pinned"),
          recommended: [],
          latest: {
            items: [],
            page: 1,
            page_size: 9,
            total: 0,
            total_pages: 0,
          },
        }}
      />,
    );
    expect(screen.getByLabelText("推荐标签")).toBeVisible();
    expect(screen.getByRole("link", { name: "# 推荐1" })).toBeVisible();
    expect(screen.getByRole("link", { name: "# 推荐2" })).toBeVisible();
    expect(screen.queryByRole("link", { name: "# 普通标签" })).toBeNull();
  });

  it("renders category related tags section and hides when empty", () => {
    const { container: emptyContainer } = render(
      <CategoryRelatedTagsSection tags={[]} />,
    );
    expect(emptyContainer).toBeEmptyDOMElement();

    render(
      <CategoryRelatedTagsSection
        tags={[
          { name: "FastAPI", slug: "fastapi", sort_order: 0, post_count: 5 },
          { name: "PostgreSQL", slug: "postgresql", sort_order: 1, post_count: 2 },
        ]}
      />,
    );
    expect(screen.getByLabelText("相关标签")).toBeVisible();
    expect(screen.getByRole("link", { name: "全部标签" })).toHaveAttribute(
      "href",
      "/tags",
    );
    expect(screen.getByRole("link", { name: "# FastAPI" })).toHaveAttribute(
      "href",
      "/tags/fastapi",
    );
    expect(listUrl("/tags", 2)).toBe("/tags?page=2");
  });

  it("renders adjacent navigation and related posts directly from backend detail data", () => {
    const { container: emptyNav } = render(
      <ArticleAdjacentNav prevPost={null} nextPost={null} />,
    );
    expect(emptyNav).toBeEmptyDOMElement();

    const { container: emptyRelated } = render(
      <ArticleRelatedPostsSection posts={[]} />,
    );
    expect(emptyRelated).toBeEmptyDOMElement();

    render(
      <>
        <ArticleAdjacentNav
          prevPost={{ title: "较新同分类文章", slug: "newer-post" }}
          nextPost={{ title: "较早同分类文章", slug: "older-post" }}
        />
        <ArticleRelatedPostsSection
          posts={[
            sample("rel-1", "同标签文章", "normal"),
            sample("rel-2", "同分类文章", "normal"),
            sample("rel-3", "全站补位文章", "normal"),
          ]}
        />
      </>,
    );
    expect(screen.getByRole("navigation", { name: "相邻文章" })).toBeVisible();
    const prevLink = screen.getByRole("link", { name: /较新同分类文章/ });
    expect(prevLink).toHaveAttribute("href", "/posts/newer-post");
    expect(prevLink).toHaveAttribute("title", "较新同分类文章");
    expect(screen.getByText("较新同分类文章")).toHaveClass("line-clamp-2");
    const nextLink = screen.getByRole("link", { name: /较早同分类文章/ });
    expect(nextLink).toHaveAttribute("href", "/posts/older-post");
    expect(nextLink).toHaveAttribute("title", "较早同分类文章");
    expect(screen.getByLabelText("相关阅读")).toBeVisible();
    expect(screen.getByRole("link", { name: "同标签文章" })).toHaveAttribute(
      "href",
      "/posts/rel-1",
    );
    expect(screen.getByRole("link", { name: "全站补位文章" })).toHaveAttribute(
      "href",
      "/posts/rel-3",
    );
  });
});
