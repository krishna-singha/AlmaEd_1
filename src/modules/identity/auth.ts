import { createHash } from 'node:crypto';
import NextAuth from 'next-auth';
import Credentials from 'next-auth/providers/credentials';
import Google from 'next-auth/providers/google';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { prisma } from '@/modules/platform/prisma';
import { authConfig } from './auth.config';

const LoginSchema = z.object({
  email: z.string().email().transform((e) => e.toLowerCase().trim()),
  password: z.string().min(1),
});

const MAX_ATTEMPTS = 10;
const LOCK_WINDOW_MS = 15 * 60 * 1000;

function hashIp(ip: string | null): string | null {
  if (!ip) return null;
  return createHash('sha256').update(ip).digest('hex').slice(0, 32);
}

async function isRateLimited(email: string): Promise<boolean> {
  const since = new Date(Date.now() - LOCK_WINDOW_MS);
  const count = await prisma.loginAttempt.count({
    where: { email, at: { gte: since } },
  });
  return count >= MAX_ATTEMPTS;
}

const googleEnabled = Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  providers: [
    ...(googleEnabled
      ? [
          Google({
            clientId: process.env.GOOGLE_CLIENT_ID!,
            clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
          }),
        ]
      : []),
    Credentials({
      async authorize(credentials, req) {
        const parsed = LoginSchema.safeParse(credentials);
        if (!parsed.success) return null;

        const { email, password } = parsed.data;
        if (await isRateLimited(email)) {
          return null;
        }

        const ip = req?.headers?.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null;
        const user = await prisma.user.findUnique({
          where: { email },
          select: {
            id: true,
            email: true,
            name: true,
            role: true,
            passwordHash: true,
            isActive: true,
            deletedAt: true,
            trialEndsAt: true,
          },
        });

        if (!user || !user.isActive || user.deletedAt || !user.passwordHash) {
          await prisma.loginAttempt.create({ data: { email, ipHash: hashIp(ip) } });
          return null;
        }

        const valid = await bcrypt.compare(password, user.passwordHash);
        if (!valid) {
          await prisma.loginAttempt.create({ data: { email, ipHash: hashIp(ip) } });
          return null;
        }

        return {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          trialEndsAt: user.trialEndsAt?.toISOString() ?? null,
        };
      },
    }),
  ],
  callbacks: {
    ...authConfig.callbacks,
    async signIn({ account, user }) {
      if (account?.provider !== 'google') return true;
      const email = user.email?.toLowerCase().trim();
      if (!email) return false;

      // Invite-only: Google login never creates accounts; an admin must pre-create the user.
      const dbUser = await prisma.user.findUnique({
        where: { email },
        select: { id: true, isActive: true, deletedAt: true },
      });
      return Boolean(dbUser && dbUser.isActive && !dbUser.deletedAt);
    },
    async jwt({ token, user, account }) {
      if (account?.provider === 'google' && user?.email) {
        const dbUser = await prisma.user.findUnique({
          where: { email: user.email.toLowerCase().trim() },
          select: { id: true, role: true, trialEndsAt: true },
        });
        if (dbUser) {
          token.sub = dbUser.id;
          token.role = dbUser.role;
          token.trialEndsAt = dbUser.trialEndsAt?.toISOString() ?? null;
        }
        return token;
      }
      if (user) {
        token.sub = user.id;
        token.role = user.role;
        token.trialEndsAt = user.trialEndsAt ?? null;
      }
      return token;
    },
  },
});
