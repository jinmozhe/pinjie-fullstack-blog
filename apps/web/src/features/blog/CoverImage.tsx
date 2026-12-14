"use client";

import { useState } from "react";
import Image from "next/image";
import { ImageOff } from "lucide-react";

import { cn } from "@/lib/utils";
import { getCategoryTheme } from "./theme";

export function CoverImage({
  src,
  title,
  priority = false,
  className,
}: {
  src: string;
  title: string;
  priority?: boolean;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  return (
    <div
      className={cn(
        "relative aspect-[2/1] overflow-hidden rounded-media bg-muted",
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
      ) : (
        <Image
          src={src}
          alt=""
          fill
          unoptimized
          priority={priority}
          sizes="(max-width: 767px) 100vw, (max-width: 1279px) 50vw, 33vw"
          className="object-cover"
          onError={() => setFailed(true)}
        />
      )}
    </div>
  );
}

/**
 * 统一文章封面：有封面图时展示图片，无封面图时按分类色渲染极简几何图形底图。
 */
export function ArticleCover({
  src,
  title,
  category,
  variant = "card",
  priority = false,
  className,
}: {
  src?: string | null;
  title: string;
  category?: { slug: string; name: string } | null;
  variant?: "featured" | "card" | "thumb" | "related";
  priority?: boolean;
  className?: string;
}) {
  const sizeClass =
    variant === "featured"
      ? "h-[200px] md:h-[340px] rounded-[14px] shadow-featured"
      : variant === "thumb"
        ? "h-[160px] w-full md:h-[140px] md:w-[220px] rounded-[10px]"
        : variant === "related"
          ? "h-[110px] w-full rounded-[10px]"
          : "h-[150px] w-full rounded-none";

  if (src) {
    return (
      <CoverImage
        src={src}
        title={title}
        priority={priority}
        className={cn("aspect-auto", sizeClass, className)}
      />
    );
  }

  const theme = getCategoryTheme(category);
  const shapeRadius =
    theme.key === "biz"
      ? "rounded-full"
      : theme.key === "life"
        ? "rounded-[8px_8px_22px_22px]"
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
          <div className="absolute -right-8 -top-16 h-[440px] w-[240px] rotate-[18deg] bg-white/45" />
          <div className="absolute inset-x-0 bottom-0 h-[84px] bg-[#B9CBDA]/70" />
          <div
            className="absolute left-1/2 top-[66px] h-[176px] w-[300px] -translate-x-1/2 rounded-[10px] shadow-[0_16px_34px_rgba(43,88,118,0.28)]"
            style={{ backgroundColor: theme.graphic }}
          />
          <div className="absolute left-1/2 top-[80px] h-[148px] w-[272px] -translate-x-1/2 rounded-[6px] bg-white p-[18px]">
            <div
              className="h-[7px] w-[55%] rounded"
              style={{ backgroundColor: theme.graphic }}
            />
            <div className="mt-3 h-[7px] w-[90%] rounded bg-[#D5DDE5]" />
            <div className="mt-3 h-[7px] w-[72%] rounded bg-[#D5DDE5]" />
            <div className="mt-3 h-[7px] w-[40%] rounded bg-[#E4C4BB]" />
          </div>
          <div
            className="absolute left-1/2 top-[242px] h-[12px] w-[360px] -translate-x-1/2 rounded-[6px]"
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
