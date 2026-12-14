"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { LogOut, Menu } from "lucide-react";
import type { CurrentUser } from "@/lib/dal";
import { CURRENT_PHASE, navForRole } from "@/lib/nav";
import { ROLE_LABEL } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/theme-toggle";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { logout } from "@/app/login/actions";

function isActive(pathname: string, href: string) {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

function NavLinks({ user, onNavigate }: { user: CurrentUser; onNavigate?: () => void }) {
  const pathname = usePathname();
  const sections = navForRole(user.role);
  // Pilih link aktif yang paling spesifik (mis. /pengaturan/pengguna, bukan /pengaturan).
  const activeHref = sections
    .flatMap((s) => s.items)
    .filter((i) => isActive(pathname, i.href))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;

  return (
    <nav className="space-y-5">
      {sections.map((section) => (
        <div key={section.label}>
          <div className="px-3 pb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {section.label}
          </div>
          <ul className="space-y-0.5">
            {section.items.map((item) => {
              const ready = item.phase <= CURRENT_PHASE;
              if (!ready) {
                return (
                  <li key={item.href}>
                    <span className="flex items-center justify-between rounded-md px-3 py-1.5 text-sm text-muted-foreground/70">
                      {item.label}
                      <span className="text-[10px] uppercase">Fase {item.phase}</span>
                    </span>
                  </li>
                );
              }
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    onClick={onNavigate}
                    className={cn(
                      "block rounded-md px-3 py-1.5 text-sm hover:bg-accent",
                      item.href === activeHref && "bg-accent font-medium",
                    )}
                  >
                    {item.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function UserBox({ user }: { user: CurrentUser }) {
  return (
    <div className="flex items-center justify-between gap-2 border-t p-3">
      <div className="min-w-0">
        <div className="truncate text-sm font-medium">{user.name}</div>
        <div className="text-xs text-muted-foreground">{ROLE_LABEL[user.role]}</div>
      </div>
      <div className="flex shrink-0 items-center">
        <ThemeToggle />
        <form action={logout}>
          <Button type="submit" variant="ghost" size="icon" aria-label="Keluar" title="Keluar">
            <LogOut className="size-4" />
          </Button>
        </form>
      </div>
    </div>
  );
}

export function AppShell({ user, children }: { user: CurrentUser; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);

  return (
    <div className="min-h-dvh md:grid md:grid-cols-[240px_1fr]">
      <aside className="sticky top-0 hidden h-dvh flex-col border-r bg-muted/30 md:flex">
        <div className="bg-blue-600 px-6 py-4 font-semibold text-white">Hubb Konveksi</div>
        <div className="flex-1 overflow-y-auto px-3 pb-4">
          <NavLinks user={user} />
        </div>
        <UserBox user={user} />
      </aside>

      <header className="sticky top-0 z-10 flex items-center gap-2 border-b border-blue-700 bg-blue-600 px-4 py-2 text-white md:hidden">
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Buka menu"
              className="hover:bg-white/15 hover:text-white dark:hover:bg-white/15"
            >
              <Menu className="size-5" />
            </Button>
          </SheetTrigger>
          <SheetContent side="left" className="flex w-72 flex-col gap-0 p-0">
            <SheetHeader className="px-6 py-4">
              <SheetTitle>Hubb Konveksi</SheetTitle>
            </SheetHeader>
            <div className="flex-1 overflow-y-auto px-3 pb-4">
              <NavLinks user={user} onNavigate={() => setOpen(false)} />
            </div>
            <UserBox user={user} />
          </SheetContent>
        </Sheet>
        <span className="font-semibold">Hubb Konveksi</span>
      </header>

      <main className="min-w-0 p-4 md:p-8">{children}</main>
    </div>
  );
}
