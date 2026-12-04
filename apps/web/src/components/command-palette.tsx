"use client";

import { Building2, CornerDownLeft, Search, type LucideIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { openWork, searchKey } from "@/lib/company";
import { cn } from "@/lib/format";
import { LEDGER_LABEL } from "@/lib/labels";
import { useApp } from "./app-provider";

export interface PaletteLink {
  href: string;
  label: string;
  icon: LucideIcon;
}

interface Item {
  key: string;
  group: "Mükellefler" | "Sayfalar";
  label: string;
  hint: string;
  icon: LucideIcon;
  badge?: number;
  run: () => void;
}

/**
 * Hızlı arama (Ctrl+K / ⌘K): mükellefe geç ya da sayfaya git.
 * Klavye: ↑/↓ seç, Enter aç, Esc kapat.
 */
export function CommandPalette({ open, onClose, links }: { open: boolean; onClose: () => void; links: PaletteLink[] }) {
  const { companies, company, setCompanyId } = useApp();
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    inputRef.current?.focus();
    return () => previous?.focus?.();
  }, [open]);

  if (!open) return null;

  const close = () => {
    setQuery("");
    setActive(0);
    onClose();
  };

  const q = searchKey(query.trim());
  const items: Item[] = [
    ...companies
      .filter((c) => !q || searchKey(`${c.name} ${c.vkn}`).includes(q))
      .sort((a, b) => openWork(b) - openWork(a))
      .map<Item>((c) => ({
        key: `c:${c.id}`,
        group: "Mükellefler",
        label: c.name,
        hint: `${LEDGER_LABEL[c.ledgerType]} · VKN ${c.vkn}${c.id === company?.id ? " · Seçili" : ""}`,
        icon: Building2,
        badge: openWork(c),
        run: () => {
          setCompanyId(c.id);
          router.push("/panel");
        },
      })),
    ...links
      .filter((l) => !q || searchKey(l.label).includes(q))
      .map<Item>((l) => ({ key: `p:${l.href}`, group: "Sayfalar", label: l.label, hint: "Sayfaya git", icon: l.icon, run: () => router.push(l.href) })),
  ];
  const current = Math.min(active, Math.max(items.length - 1, 0));

  function choose(item: Item | undefined) {
    if (!item) return;
    item.run();
    close();
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((current + 1) % Math.max(items.length, 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((current - 1 + items.length) % Math.max(items.length, 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      choose(items[current]);
    }
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center p-4 pt-[12vh]" role="dialog" aria-modal="true" aria-label="Hızlı arama">
      <button type="button" tabIndex={-1} className="absolute inset-0 bg-lacivert-950/50" onClick={close} aria-label="Aramayı kapat" />
      <div className="animate-toast-in relative w-full max-w-xl overflow-hidden rounded-2xl border border-cizgi bg-white shadow-kart-ust" onKeyDown={onKeyDown}>
        <div className="flex items-center gap-3 border-b border-gri-100 px-4">
          <Search className="size-5 shrink-0 text-gri-500" aria-hidden />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            placeholder="Mükellef ya da sayfa ara…"
            className="odak-kapsayici h-14 min-w-0 flex-1 bg-transparent text-base text-lacivert-950 outline-none placeholder:text-gri-500"
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={items[current] ? `${listId}-${current}` : undefined}
          />
          <kbd className="rounded border border-gri-200 bg-gri-50 px-1.5 py-0.5 text-xs font-medium text-gri-600">Esc</kbd>
        </div>
        <ul id={listId} role="listbox" className="max-h-[50vh] overflow-y-auto p-2">
          {items.length === 0 && <li className="px-3 py-8 text-center text-[15px] text-gri-600">“{query.trim()}” için sonuç yok.</li>}
          {items.map((item, i) => (
            <li key={item.key} role="presentation">
              {(i === 0 || items[i - 1].group !== item.group) && (
                <p className="px-3 pb-1 pt-2 text-[13px] font-semibold text-gri-600">{item.group}</p>
              )}
              <div
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === current}
                onMouseMove={() => setActive(i)}
                onClick={() => choose(item)}
                className={cn("flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5", i === current && "bg-lacivert-50")}
              >
                <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-gri-100 text-gri-600 ring-1 ring-inset ring-gri-200">
                  <item.icon className="size-4" aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold text-lacivert-950">{item.label}</span>
                  <span className="block truncate text-sm text-gri-600">{item.hint}</span>
                </span>
                {item.badge !== undefined && item.badge > 0 && (
                  <span className="rounded-full bg-lacivert-950 px-2 py-0.5 text-xs font-bold text-white tabular" title="Bekleyen iş">
                    {item.badge}
                  </span>
                )}
                {i === current && <CornerDownLeft className="size-4 text-gri-500" aria-hidden />}
              </div>
            </li>
          ))}
        </ul>
        <p className="border-t border-gri-100 bg-gri-50 px-4 py-2 text-xs text-gri-600">↑ ↓ ile seçin · Enter ile açın · Ctrl K ile her yerden açılır</p>
      </div>
    </div>
  );
}
