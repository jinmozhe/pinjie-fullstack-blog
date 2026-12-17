import type { PostType } from "@pinjie/api-client";

/** 文章展示类型选项，供后台列表筛选、行内切换与文章编辑器共用。 */
export const POST_TYPE_OPTIONS: { value: PostType; label: string }[] = [
  { value: "normal", label: "普通" },
  { value: "pinned", label: "置顶" },
  { value: "recommended", label: "推荐" },
];

/** 文章展示类型的中文文案与 Ant Design 标签色映射。 */
export const POST_TYPE_META: Record<PostType, { label: string; color: string }> = {
  normal: { label: "普通", color: "default" },
  pinned: { label: "置顶", color: "blue" },
  recommended: { label: "推荐", color: "gold" },
};

export function resolvePostType(value?: PostType | null): PostType {
  if (value === "pinned" || value === "recommended") return value;
  return "normal";
}
