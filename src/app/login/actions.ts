'use server';

import { AuthError } from 'next-auth';
import { signIn } from '@/modules/identity/auth';

export interface LoginState {
  error?: string;
}

export async function loginWithCredentials(
  _prev: LoginState | undefined,
  formData: FormData,
): Promise<LoginState> {
  const email = String(formData.get('email') ?? '').trim();
  const password = String(formData.get('password') ?? '');
  if (!email || !password) {
    return { error: 'Please enter both email and password.' };
  }

  try {
    await signIn('credentials', { email, password, redirectTo: '/dashboard' });
    return {};
  } catch (err) {
    if (err instanceof AuthError) {
      if (err.type === 'AccessDenied') {
        return { error: 'This account is inactive or not authorized.' };
      }
      return { error: 'Incorrect email or password.' };
    }
    throw err;
  }
}

export async function loginWithGoogle(): Promise<void> {
  await signIn('google', { redirectTo: '/dashboard' });
}
