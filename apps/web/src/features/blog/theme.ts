export type CategoryThemeKey = "tech" | "biz" | "life";

export type CategoryTheme = {
  key: CategoryThemeKey;
  graphic: string;
  tint: string;
  text: string;
  gradientFrom: string;
  gradientTo: string;
};

const CATEGORY_THEMES: Record<CategoryThemeKey, CategoryTheme> = {
  tech: {
    key: "tech",
    graphic: "#2B5876",
    tint: "#E4EDF3",
    text: "#1F4560",
    gradientFrom: "#DCE7EF",
    gradientTo: "#F4F7FA",
  },
  biz: {
    key: "biz",
    graphic: "#B5472F",
    tint: "#FBEAE5",
    text: "#9C3A25",
    gradientFrom: "#F6EBE7",
    gradientTo: "#FAF7F5",
  },
  life: {
    key: "life",
    graphic: "#1F7A70",
    tint: "#DFF1EE",
    text: "#17625A",
    gradientFrom: "#DDEFEC",
    gradientTo: "#F5F9F9",
  },
};

export function getCategoryTheme(
  category?: { slug: string; name: string } | null,
): CategoryTheme {
  if (!category) return CATEGORY_THEMES.tech;
  const target = `${category.slug} ${category.name}`.toLowerCase();
  if (
    target.includes("biz") ||
    target.includes("side") ||
    target.includes("副业") ||
    target.includes("独立") ||
    target.includes("商业")
  ) {
    return CATEGORY_THEMES.biz;
  }
  if (
    target.includes("life") ||
    target.includes("note") ||
    target.includes("生活") ||
    target.includes("随笔") ||
    target.includes("阅读")
  ) {
    return CATEGORY_THEMES.life;
  }
  if (
    target.includes("ai") ||
    target.includes("tech") ||
    target.includes("dev") ||
    target.includes("技术")
  ) {
    return CATEGORY_THEMES.tech;
  }
  // 其余分类按 slug 稳定映射到三套已登记配色，避免未登记色值
  let hash = 0;
  for (let i = 0; i < category.slug.length; i += 1) {
    hash = (hash * 31 + category.slug.charCodeAt(i)) >>> 0;
  }
  const keys: CategoryThemeKey[] = ["tech", "biz", "life"];
  return CATEGORY_THEMES[keys[hash % keys.length] ?? "tech"];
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
