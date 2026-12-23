'use client';

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useFormStatus } from 'react-dom';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { Role } from '@prisma/client';
import { cn } from '@/components/ui/cn';
import { Avatar } from '@/components/ui/avatar';
import { Logo } from '@/components/ui/logo';
import { FloatingChat } from '@/components/floating-chat';
import { PushPromptBanner } from '@/components/push-optin';
import { NavbarSearch } from '@/components/navbar-search';
import { NotificationBell } from '@/components/notification-bell';
import { NAV_BY_ROLE, type NavSection } from '@/shared/nav';
import {
  ChevronDownIcon,
  MenuIcon,
  MoonIcon,
  PlusIcon,
  SunIcon,
  XIcon,
} from '@/components/ui/icons';

const ROLE_LABEL: Record<Role, string> = {
  ADMIN: 'Admin',
  TEACHER: 'Teacher',
  STUDENT: 'Student',
  GUARDIAN: 'Guardian',
};

const ROLE_HOME: Record<Role, string> = {
  ADMIN: '/admin',
  TEACHER: '/teacher',
  STUDENT: '/student',
  GUARDIAN: '/guardian',
};

function activeHref(sections: NavSection[], pathname: string): string | undefined {
  return sections
    .flatMap((s) => s.items)
    .filter((i) => pathname === i.href || pathname.startsWith(`${i.href}/`))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;
}

function NavLinks({
  sections,
  pathname,
  onNavigate,
}: {
  sections: NavSection[];
  pathname: string;
  onNavigate?: () => void;
}) {
  const active = activeHref(sections, pathname);
  return (
    <nav className="flex flex-col">
      {sections.map((section, idx) => (
        <div key={section.title ?? idx} className="flex flex-col gap-0.5">
          {section.title && (
            <p className="px-3 pb-1 pt-4 text-xs uppercase tracking-wide text-ink-subtle">
              {section.title}
            </p>
          )}
          {section.items.map((item) => {
            const on = item.href === active;
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={onNavigate}
                aria-current={on ? 'page' : undefined}
                className={cn(
                  'flex h-9 items-center gap-3 rounded-md px-3 text-sm transition-colors duration-150',
                  on
                    ? 'bg-primary-600/[0.08] font-medium text-primary-700'
                    : 'text-ink-muted hover:bg-surface/70 hover:text-ink',
                )}
              >
                <Icon className={cn('h-[18px] w-[18px] flex-none', on ? 'text-primary-600' : 'text-ink-subtle')} />
                <span className="truncate whitespace-nowrap">{item.label}</span>
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}

function DropdownMenu({
  label,
  button,
  className,
  children,
}: {
  label: string;
  button: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onEvent = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onEvent);
    document.addEventListener('keydown', onEvent);
    return () => {
      document.removeEventListener('mousedown', onEvent);
      document.removeEventListener('keydown', onEvent);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={className}
      >
        {button}
      </button>
      {open && (
        <div
          onClick={(e) => {
            const target = e.target as HTMLElement;
            if (target.closest('form')) return;
            setOpen(false);
          }}
          className="absolute right-0 top-full z-40 mt-2 w-56 rounded-xl border border-line bg-surface p-1 shadow-lg"
        >
          {children}
        </div>
      )}
    </div>
  );
}

function SignOutButton({ className }: { className: string }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className={cn(className, 'text-danger disabled:opacity-60')}
    >
      {pending ? 'Signing out…' : 'Sign out'}
    </button>
  );
}

export function DashboardShell({
  userId,
  name,
  role,
  onSignOut,
  children,
}: {
  userId: string;
  name: string;
  role: Role;
  pendingRequests?: number;
  onSignOut: () => Promise<void>;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const dark = useSyncExternalStore(
    (onStoreChange) => {
      window.addEventListener('almaed-theme-change', onStoreChange);
      return () => window.removeEventListener('almaed-theme-change', onStoreChange);
    },
    () => localStorage.getItem('almaed-theme') === 'dark',
    () => false,
  );

  function toggleTheme() {
    localStorage.setItem('almaed-theme', dark ? 'light' : 'dark');
    window.dispatchEvent(new Event('almaed-theme-change'));
  }

  const sections = NAV_BY_ROLE[role];
  const menuItemClass =
    'flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-ink-muted transition-colors hover:bg-surface-muted hover:text-ink';

  return (
    <div data-theme={dark ? 'dark' : 'light'} className="flex h-screen flex-col overflow-hidden bg-canvas text-ink">
      {/* Top Bar */}
      <header className="z-30 flex h-14 flex-none items-center gap-3 border-b border-line bg-surface px-4 lg:px-6">
        <button
          type="button"
          onClick={() => setMobileOpen((o) => !o)}
          aria-label="Toggle navigation"
          className="inline-flex h-9 w-9 items-center justify-center rounded-md text-ink-muted hover:bg-surface-muted lg:hidden"
        >
          {mobileOpen ? <XIcon className="h-5 w-5" /> : <MenuIcon className="h-5 w-5" />}
        </button>

        <Link href={ROLE_HOME[role]} className="flex-none">
          <Logo />
        </Link>

        <div id="page-title" className="hidden min-w-0 flex-1 pl-4 lg:block" />

        <div className="ml-auto flex items-center gap-2">
          <div id="page-action" className="hidden lg:flex lg:items-center lg:gap-2" />

          {role === 'ADMIN' && (
            <>
              <NavbarSearch />

              <DropdownMenu
                label="Create new"
                className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary-600 px-3 text-xs font-medium text-white hover:bg-primary-700"
                button={
                  <>
                    <PlusIcon className="h-4 w-4" />
                    <span className="hidden sm:inline">New</span>
                  </>
                }
              >
                <Link href="/admin/batches" className={menuItemClass}>Batch</Link>
                <Link href="/admin/students" className={menuItemClass}>Student</Link>
                <Link href="/admin/teachers" className={menuItemClass}>Teacher</Link>
              </DropdownMenu>
            </>
          )}

          <NotificationBell />

          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Toggle dark mode"
            className="inline-flex h-9 w-9 items-center justify-center rounded-md text-ink-muted hover:bg-surface-muted"
          >
            {dark ? <SunIcon className="h-4 w-4" /> : <MoonIcon className="h-4 w-4" />}
          </button>

          <DropdownMenu
            label="Account menu"
            className="inline-flex items-center gap-2 rounded-full py-1 pl-1 pr-2 hover:bg-surface-muted"
            button={
              <>
                <Avatar name={name} />
                <span className="hidden text-left text-xs sm:block">
                  <span className="block font-medium text-ink">{name}</span>
                  <span className="block text-ink-subtle">{ROLE_LABEL[role]}</span>
                </span>
                <ChevronDownIcon className="h-3.5 w-3.5 text-ink-subtle" />
              </>
            }
          >
            <div className="border-b border-line px-3 py-2 text-xs">
              <div className="font-medium text-ink">{name}</div>
              <div className="text-ink-subtle">{ROLE_LABEL[role]}</div>
            </div>
            <Link href="/profile" className={menuItemClass}>
              Profile
            </Link>
            <Link href="/settings" className={menuItemClass}>
              Settings
            </Link>
            <div className="my-1 border-t border-line" />
            <form action={onSignOut}>
              <SignOutButton className={menuItemClass} />
            </form>
          </DropdownMenu>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Desktop Grey Sidebar */}
        <aside className="hidden w-56 flex-none overflow-y-auto overscroll-contain border-r border-line bg-surface-muted/60 px-3 py-4 lg:block">
          <NavLinks sections={sections} pathname={pathname} />
        </aside>

        {/* Mobile Drawer */}
        {mobileOpen && (
          <div className="fixed inset-0 top-14 z-30 flex lg:hidden">
            <div className="w-64 overflow-y-auto overscroll-contain border-r border-line bg-surface px-3 py-4 shadow-xl">
              <NavLinks sections={sections} pathname={pathname} onNavigate={() => setMobileOpen(false)} />
            </div>
            <div className="flex-1 bg-black/30" onClick={() => setMobileOpen(false)} />
          </div>
        )}

        {/* Main Content */}
        <main className="min-w-0 flex-1 overflow-y-auto overscroll-contain px-4 py-6 sm:px-8">
          <div className="mx-auto max-w-7xl">
            <PushPromptBanner />
            {children}
          </div>
        </main>
      </div>

      <FloatingChat userId={userId} role={role} />
    </div>
  );
}
