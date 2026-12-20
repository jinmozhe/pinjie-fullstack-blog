"use client";

import { useState } from "react";
import Image from "next/image";
import { ImageOff } from "lucide-react";

import { cn } from "@/lib/utils";
import { getCategoryTheme } from "./theme";

export function CoverImage({
  src,
  mobileSrc,
  title,
  alt = "",
  priority = false,
  className,
}: {
  src: string;
  mobileSrc?: string | null;
  title: string;
  alt?: string;
  priority?: boolean;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  const hasMobileVariant = Boolean(mobileSrc && mobileSrc !== src);
  // 存在 <picture> 移动端变体时，避免 Next.js priority 向 <head> 注入无条件 PC 主图 preload。
  const imageNode = (
    <Image
      src={src}
      alt={alt}
      fill
      unoptimized
      priority={hasMobileVariant ? false : priority}
      loading={hasMobileVariant && priority ? "eager" : undefined}
      fetchPriority={priority ? "high" : undefined}
      className="object-cover"
      onError={() => setFailed(true)}
    />
  );

  return (
    <div
      className={cn(
        "relative aspect-[2.35/1] overflow-hidden rounded-media bg-muted",
        className,
      )}
    >
      {failed ? (
        <div
          role="img"
          aria-label={`${title}的封面加载失败`}
          className="flex h-full items-center justify-center gap-2 text-meta text-muted-foreground"
        >
          <ImageOff size={20} aria-hidden="true" />
          封面暂不可用
        </div>
      ) : hasMobileVariant ? (
        <picture className="block h-full w-full">
          <source media="(max-width: 767px)" srcSet={mobileSrc ?? undefined} />
          {imageNode}
        </picture>
      ) : (
        imageNode
      )}
    </div>
  );
}

/**
 * 统一文章封面：全站保持 2.35:1 比例；精选与详情位 PC 用主图、移动端用缩略图，列表位统一优先用缩略图。
 */
export function ArticleCover({
  src,
  thumbSrc,
  title,
  alt,
  category,
  variant = "card",
  priority = false,
  className,
}: {
  src?: string | null;
  thumbSrc?: string | null;
  title: string;
  alt?: string;
  category?: { slug: string; name: string; color_theme?: string | null } | null;
  variant?: "featured" | "card" | "thumb" | "related";
  priority?: boolean;
  className?: string;
}) {
  const sizeClass =
    variant === "featured"
      ? "w-full aspect-[2.35/1] rounded-[14px] shadow-featured"
      : variant === "thumb"
        ? "w-full md:w-[280px] aspect-[2.35/1] rounded-[10px]"
        : variant === "related"
          ? "w-full aspect-[2.35/1] rounded-[10px]"
          : "w-full aspect-[2.35/1] rounded-none";

  if (src) {
    const isLargeSlot = variant === "featured";
    const desktopSrc = isLargeSlot ? src : thumbSrc || src;
    const mobileVariant = isLargeSlot ? thumbSrc : null;
    return (
      <CoverImage
        src={desktopSrc}
        mobileSrc={mobileVariant}
        title={title}
        alt={alt}
        priority={priority}
        className={cn(sizeClass, className)}
      />
    );
  }

  const theme = getCategoryTheme(category);
  const shapeRadius =
    theme.key === "terracotta"
      ? "rounded-full"
      : theme.key === "jade_teal"
        ? "rounded-[8px_8px_22px_22px]"
        : theme.key === "amber_ochre"
          ? "rounded-[18px_6px_18px_6px]"
          : theme.key === "moss_olive"
            ? "rounded-[22px_22px_8px_8px]"
            : theme.key === "rose_clay"
              ? "rounded-[6px_18px_6px_18px]"
              : "rounded-[12px]";

  return (
    <div
      aria-hidden="true"
      className={cn("relative overflow-hidden", sizeClass, className)}
      style={{
        background: `linear-gradient(135deg, ${theme.gradientFrom}, ${theme.gradientTo})`,
      }}
    >
      {variant === "featured" ? (
        <>
          <div className="absolute -right-[4%] -top-[18%] h-[130%] w-[28%] rotate-[18deg] bg-white/45" />
          <div className="absolute inset-x-0 bottom-0 h-[24%] bg-[#B9CBDA]/70" />
          <div
            className="absolute left-1/2 top-[19%] h-[52%] w-[36%] -translate-x-1/2 rounded-[10px] shadow-[0_16px_34px_rgba(43,88,118,0.28)]"
            style={{ backgroundColor: theme.graphic }}
          />
          <div className="absolute left-1/2 top-[23%] flex h-[44%] w-[32%] -translate-x-1/2 flex-col justify-center gap-[10%] rounded-[6px] bg-white p-[2.2%]">
            <div
              className="h-[10%] w-[55%] rounded"
              style={{ backgroundColor: theme.graphic }}
            />
            <div className="h-[10%] w-[90%] rounded bg-[#D5DDE5]" />
            <div className="h-[10%] w-[72%] rounded bg-[#D5DDE5]" />
            <div className="h-[10%] w-[40%] rounded bg-[#E4C4BB]" />
          </div>
          <div
            className="absolute left-1/2 top-[71%] h-[3.5%] w-[44%] -translate-x-1/2 rounded-[6px]"
            style={{ backgroundColor: theme.text }}
          />
        </>
      ) : (
        <div
          className={cn(
            "absolute left-1/2 top-1/2 h-11 w-11 -translate-x-1/2 -translate-y-1/2 opacity-90",
            shapeRadius,
          )}
          style={{ backgroundColor: theme.graphic }}
        />
      )}
    </div>
  );
}
