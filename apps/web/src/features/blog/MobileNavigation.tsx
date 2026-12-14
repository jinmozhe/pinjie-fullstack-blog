"use client";

import { Menu } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";

export function MobileNavigation({
  children,
  name,
}: {
  children: ReactNode;
  name: string;
}) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 768px)");
    const closeOnDesktop = () => {
      if (desktop.matches) setOpen(false);
    };
    desktop.addEventListener("change", closeOnDesktop);
    return () => desktop.removeEventListener("change", closeOnDesktop);
  }, []);

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="打开导航"
          className="h-11 w-10 text-[var(--text-sub)] hover:text-[var(--brand)]"
        >
          <Menu size={20} strokeWidth={1.9} aria-hidden="true" />
        </Button>
      </SheetTrigger>
      <SheetContent side="right" className="px-4">
        <div className="flex h-12 items-center pl-3.5 pr-10">
          <SheetTitle className="text-[13px] font-bold tracking-[0.08em] text-[var(--text-muted)]">
            {name}
          </SheetTitle>
        </div>
        <SheetDescription className="sr-only">
          浏览博客分类、热门标签与订阅入口
        </SheetDescription>
        {children}
      </SheetContent>
    </Sheet>
  );
}
