import type { CategoryColorTheme } from "@pinjie/api-client";
import { CheckOutlined } from "@ant-design/icons";

export interface CategoryColorThemeOption {
  value: CategoryColorTheme;
  label: string;
  description: string;
  graphic: string;
  tint: string;
  text: string;
}

export const DEFAULT_CATEGORY_COLOR_THEME: CategoryColorTheme = "ink_blue";

export const CATEGORY_COLOR_THEME_OPTIONS: readonly CategoryColorThemeOption[] = [
  {
    value: "ink_blue",
    label: "墨青蓝",
    description: "品牌主色，技术工程",
    graphic: "#2B5876",
    tint: "#E4EDF3",
    text: "#1F4560",
  },
  {
    value: "terracotta",
    label: "砖红",
    description: "暖陶质感，副业商业",
    graphic: "#B5472F",
    tint: "#FBEAE5",
    text: "#9C3A25",
  },
  {
    value: "jade_teal",
    label: "青绿",
    description: "竹青松绿，生活随笔",
    graphic: "#1F7A70",
    tint: "#DFF1EE",
    text: "#17625A",
  },
  {
    value: "amber_ochre",
    label: "琥珀棕",
    description: "赭石书卷，读书复盘",
    graphic: "#9E6324",
    tint: "#F9F0DD",
    text: "#7A4A16",
  },
  {
    value: "moss_olive",
    label: "橄榄绿",
    description: "苔原草木，效率方法",
    graphic: "#557034",
    tint: "#EAF1E1",
    text: "#3E5522",
  },
  {
    value: "rose_clay",
    label: "绛梅红",
    description: "低饱和绛梅，设计创作",
    graphic: "#94435E",
    tint: "#F6E9EE",
    text: "#78324A",
  },
] as const;

export function findCategoryColorTheme(
  value?: CategoryColorTheme | null,
): CategoryColorThemeOption | undefined {
  if (!value) return undefined;
  return CATEGORY_COLOR_THEME_OPTIONS.find((item) => item.value === value);
}

export function CategoryThemePill({ value }: { value?: CategoryColorTheme | null }) {
  const option = findCategoryColorTheme(value);
  if (!option) {
    return (
      <span className="blog-theme-pill blog-theme-pill-auto">
        <span className="blog-theme-dot" style={{ backgroundColor: "#9DB2C2" }} aria-hidden="true" />
        默认自动
      </span>
    );
  }
  return (
    <span
      className="blog-theme-pill"
      style={{ backgroundColor: option.tint, color: option.text }}
    >
      <span className="blog-theme-dot" style={{ backgroundColor: option.graphic }} aria-hidden="true" />
      {option.label}
    </span>
  );
}

export function CategoryThemePicker({
  value,
  onChange,
  disabled,
}: {
  value?: CategoryColorTheme | null;
  onChange?: (next: CategoryColorTheme) => void;
  disabled?: boolean;
}) {
  return (
    <div role="radiogroup" aria-label="分类配色主题" className="blog-theme-grid">
      {CATEGORY_COLOR_THEME_OPTIONS.map((option) => {
        const active = value === option.value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={disabled}
            className={`blog-theme-option${active ? " is-active" : ""}`}
            style={active ? { borderColor: option.graphic, boxShadow: `0 0 0 1px ${option.graphic}` } : undefined}
            onClick={() => onChange?.(option.value)}
          >
            <div className="blog-theme-option-head">
              <span
                className="blog-theme-pill"
                style={{ backgroundColor: option.tint, color: option.text }}
              >
                <span className="blog-theme-dot" style={{ backgroundColor: option.graphic }} aria-hidden="true" />
                {option.label}
              </span>
              {active && (
                <CheckOutlined className="blog-theme-check" style={{ color: option.graphic }} aria-hidden="true" />
              )}
            </div>
            <span className="blog-theme-option-desc">{option.description}</span>
          </button>
        );
      })}
    </div>
  );
}
