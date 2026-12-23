import Link from 'next/link';
import { auth } from '@/modules/identity/auth';
import { Logo } from '@/components/ui/logo';
import { buttonVariants } from '@/components/ui/button';

export async function PublicHeader() {
  const session = await auth();
  const cta = session
    ? { href: '/dashboard', label: 'Go to dashboard' }
    : { href: '/login', label: 'Log in' };

  return (
    <header className="sticky top-0 z-40 border-b border-line/80 bg-surface/85 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
        <Link href="/" className="rounded-md" aria-label="AlmaEd home">
          <Logo tagline className="text-xl" />
        </Link>
        <nav className="flex items-center gap-1 sm:gap-2" aria-label="Main">
          {[
            ['/#how-we-teach', 'How we teach'],
            ['/#why-almaed', 'Why AlmaEd'],
            ['/#parents', 'For parents'],
            ['/#contact', 'Contact'],
            ['/courses', 'Courses'],
          ].map(([href, label]) => (
            <Link
              key={href}
              href={href ?? '/'}
              className="hidden rounded-md px-3 py-2 text-sm font-medium text-ink-muted transition-colors hover:bg-surface-muted hover:text-ink md:inline-block"
            >
              {label}
            </Link>
          ))}
          <Link
            href={cta.href}
            className={buttonVariants({
              variant: session ? 'primary' : 'secondary',
              size: 'md',
              className: 'ml-1',
            })}
          >
            {cta.label}
          </Link>
          {!session && (
            <Link
              href="/book"
              className={buttonVariants({ size: 'md', className: 'ml-1 hidden sm:inline-flex' })}
            >
              Book a free demo
            </Link>
          )}
        </nav>
      </div>
    </header>
  );
}
