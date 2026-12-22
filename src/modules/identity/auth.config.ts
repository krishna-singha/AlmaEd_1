import type { NextAuthConfig } from 'next-auth';
import type { Role } from '@prisma/client';

declare module 'next-auth' {
  interface User {
    role: Role;
    trialEndsAt?: string | null;
  }
  interface Session {
    user: {
      id: string;
      email: string;
      name: string;
      role: Role;
      trialEndsAt?: string | null;
    };
  }
}

export const authConfig: NextAuthConfig = {
  session: { strategy: 'jwt' },
  pages: { signIn: '/login' },
  providers: [],
  callbacks: {
    jwt({ token, user }) {
      if (user) {
        token.sub = user.id;
        token.role = user.role;
        token.trialEndsAt = user.trialEndsAt ?? null;
      }
      return token;
    },
    session({ session, token }) {
      if (session.user && token.sub) {
        session.user.id = token.sub;
        session.user.role = token.role as Role;
        session.user.trialEndsAt = (token.trialEndsAt as string | null) ?? null;
      }
      return session;
    },
  },
};
