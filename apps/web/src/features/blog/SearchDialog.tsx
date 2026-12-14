"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { Search, X } from "lucide-react";
import { useState } from "react";

import { SearchForm } from "./SearchForm";

export function SearchDialog({ query = "" }: { query?: string }) {
  const [open, setOpen] = useState(false);

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        <button
          type="button"
          aria-label="搜索文章"
          className="inline-flex h-11 w-10 items-center justify-center rounded-control text-[var(--text-sub)] transition-colors duration-hover hover:text-[var(--brand)]"
        >
          <Search size={19} strokeWidth={1.9} aria-hidden="true" />
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[var(--z-overlay)] bg-[#16212B]/40 duration-panel data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=open]:fade-in-0 data-[state=closed]:fade-out-0" />
        <Dialog.Content className="fixed left-1/2 top-[16vh] z-[var(--z-dialog)] w-[min(520px,calc(100vw-32px))] -translate-x-1/2 rounded-[14px] bg-card p-6 shadow-card focus:outline-none">
          <div className="mb-4 flex items-center justify-between">
            <Dialog.Title className="font-serif text-[18px] font-bold text-[var(--text)]">
              搜索文章
            </Dialog.Title>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="关闭搜索"
                className="inline-flex h-11 w-11 items-center justify-center rounded-control text-[var(--text-sub)] transition-colors duration-hover hover:text-[var(--brand)]"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </Dialog.Close>
          </div>
          <Dialog.Description className="mb-4 text-[13px] text-[var(--text-muted)]">
            输入关键词检索公开文章的标题与摘要。
          </Dialog.Description>
          <SearchForm query={query} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
