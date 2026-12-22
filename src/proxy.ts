import NextAuth from 'next-auth';
import { NextResponse } from 'next/server';
import { authConfig } from '@/modules/identity/auth.config';

const { auth } = NextAuth(authConfig);

const ROLE_HOME: Record<string, string> = {
  ADMIN: '/admin',
  TEACHER: '/teacher',
  STUDENT: '/student',
  GUARDIAN: '/guardian',
};

const PUBLIC_ROUTES = new Set([
  '/',
  '/login',
  '/register',
  '/forgot-password',
  '/reset-password',
  '/book',
  '/courses',
  '/privacy',
  '/terms',
]);

export const proxy = auth((req) => {
  const { pathname } = req.nextUrl;
  const session = req.auth;
  const role = session?.user?.role;

  if (!session) {
    if (PUBLIC_ROUTES.has(pathname)) return NextResponse.next();
    return NextResponse.redirect(new URL('/login', req.nextUrl));
  }

  if (role === 'STUDENT' && session.user.trialEndsAt) {
    if (!pathname.startsWith('/student/ai-class')) {
      return NextResponse.redirect(new URL('/student/ai-class', req.nextUrl));
    }
    return NextResponse.next();
  }

  const home = role ? ROLE_HOME[role] : undefined;
  if (home && (pathname === '/login' || pathname === '/register' || pathname === '/dashboard')) {
    return NextResponse.redirect(new URL(home, req.nextUrl));
  }

  if (role && home) {
    const protectedPrefixes = ['/admin', '/teacher', '/student', '/guardian'];
    const hitsProtected = protectedPrefixes.some((p) => pathname.startsWith(p));
    if (hitsProtected && !pathname.startsWith(home)) {
      return NextResponse.redirect(new URL(home, req.nextUrl));
    }
  }

  return NextResponse.next();
});

export const config = {
  matcher: ['/((?!api|_next/static|_next/image|favicon.ico|.*\\.[a-zA-Z0-9]+$).*)'],
};
