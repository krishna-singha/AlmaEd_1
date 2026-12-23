import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { Lexend } from 'next/font/google';
import './globals.css';

const lexend = Lexend({ subsets: ['latin'], variable: '--font-sans', display: 'swap' });

export const metadata: Metadata = {
  title: 'AlmaEd',
  description: 'One-on-one and batch coaching on Google Meet.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={lexend.variable}>
      <body className="min-h-screen bg-canvas font-[family-name:var(--font-sans)] text-ink antialiased">
        {children}
      </body>
    </html>
  );
}
