import type { CategoryColorTheme } from "@pinjie/api-client";

export type CategoryThemeKey = CategoryColorTheme;

export type CategoryTheme = {
  key: CategoryThemeKey;
  graphic: string;
  tint: string;
  text: string;
  gradientFrom: string;
  gradientTo: string;
};

const CATEGORY_THEMES: Record<CategoryThemeKey, CategoryTheme> = {
  ink_blue: {
    key: "ink_blue",
    graphic: "#2B5876",
    tint: "#E4EDF3",
    text: "#1F4560",
    gradientFrom: "#DCE7EF",
    gradientTo: "#F4F7FA",
  },
  terracotta: {
    key: "terracotta",
    graphic: "#B5472F",
    tint: "#FBEAE5",
    text: "#9C3A25",
    gradientFrom: "#F6EBE7",
    gradientTo: "#FAF7F5",
  },
  jade_teal: {
    key: "jade_teal",
    graphic: "#1F7A70",
    tint: "#DFF1EE",
    text: "#17625A",
    gradientFrom: "#DDEFEC",
    gradientTo: "#F5F9F9",
  },
  amber_ochre: {
    key: "amber_ochre",
    graphic: "#9E6324",
    tint: "#F9F0DD",
    text: "#7A4A16",
    gradientFrom: "#F4E9D4",
    gradientTo: "#FAF8F3",
  },
  moss_olive: {
    key: "moss_olive",
    graphic: "#557034",
    tint: "#EAF1E1",
    text: "#3E5522",
    gradientFrom: "#E2ECDA",
    gradientTo: "#F7FAF4",
  },
  rose_clay: {
    key: "rose_clay",
    graphic: "#94435E",
    tint: "#F6E9EE",
    text: "#78324A",
    gradientFrom: "#F1E3E8",
    gradientTo: "#FAF6F8",
  },
};

function isCategoryThemeKey(value: string): value is CategoryThemeKey {
  return Object.prototype.hasOwnProperty.call(CATEGORY_THEMES, value);
}

export function getCategoryTheme(
  category?: {
    slug: string;
    name: string;
    color_theme?: CategoryColorTheme | string | null;
  } | null,
): CategoryTheme {
  if (!category) return CATEGORY_THEMES.ink_blue;
  if (category.color_theme && isCategoryThemeKey(category.color_theme)) {
    return CATEGORY_THEMES[category.color_theme];
  }
  const target = `${category.slug} ${category.name}`.toLowerCase();
  if (
    target.includes("biz") ||
    target.includes("side") ||
    target.includes("副业") ||
    target.includes("独立") ||
    target.includes("商业")
  ) {
    return CATEGORY_THEMES.terracotta;
  }
  if (
    target.includes("life") ||
    target.includes("note") ||
    target.includes("生活") ||
    target.includes("随笔") ||
    target.includes("阅读")
  ) {
    return CATEGORY_THEMES.jade_teal;
  }
  if (
    target.includes("ai") ||
    target.includes("tech") ||
    target.includes("dev") ||
    target.includes("技术")
  ) {
    return CATEGORY_THEMES.ink_blue;
  }
  // 历史未指定配色主题的分类按 slug 稳定回退到既有三套配色，避免旧数据突然变色
  let hash = 0;
  for (let i = 0; i < category.slug.length; i += 1) {
    hash = (hash * 31 + category.slug.charCodeAt(i)) >>> 0;
  }
  const fallbackKeys: CategoryThemeKey[] = [
    "ink_blue",
    "terracotta",
    "jade_teal",
  ];
  return CATEGORY_THEMES[fallbackKeys[hash % fallbackKeys.length] ?? "ink_blue"];
}

export type TocHeading = {
  id: string;
  text: string;
  level: 2 | 3;
};

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

/**
 * 为后端渲染的安全 HTML 中的 h2/h3 注入稳定锚点 id，并提取目录列表。
 */
export function extractHeadingsAndInjectIds(html: string): {
  html: string;
  headings: TocHeading[];
} {
  const headings: TocHeading[] = [];
  let index = 0;
  const nextHtml = html.replace(
    /<(h[23])([^>]*)>([\s\S]*?)<\/\1>/gi,
    (full, tag: string, attrs: string, inner: string) => {
      const level = tag.toLowerCase() === "h2" ? 2 : 3;
      const plainText = decodeHtmlEntities(
        inner.replace(/<[^>]+>/g, "").trim(),
      );
      if (!plainText) return full;
      const existingIdMatch = attrs.match(/\sid=["']([^"']+)["']/i);
      index += 1;
      const id = existingIdMatch?.[1] ?? `section-${index}`;
      headings.push({ id, text: plainText, level });
      if (existingIdMatch) return full;
      return `<${tag}${attrs} id="${id}">${inner}</${tag}>`;
    },
  );
  return { html: nextHtml, headings };
}

/**
 * 根据正文 HTML 字符数估算阅读时间（至少 1 分钟）。
 */
export function estimateReadingMinutes(html: string): number {
  const text = html.replace(/<[^>]+>/g, "").replace(/\s+/g, "");
  return Math.max(1, Math.ceil(text.length / 350));
}
