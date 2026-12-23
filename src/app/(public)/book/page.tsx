import type { Metadata } from 'next';
import { CheckIcon } from '@/components/ui/icons';
import { fromIstDateTime, formatIstDay } from '@/shared/ist';
import { BookForm } from './book-form';

export const metadata: Metadata = { title: 'Book a free demo · AlmaEd' };
export const dynamic = 'force-dynamic';

function upcomingIstDemoSlots(): string[] {
  const now = new Date();
  const hours = ['17:00', '18:30', '20:00'];
  const slots: string[] = [];

  for (let d = 1; d <= 4; d++) {
    const day = formatIstDay(new Date(now.getTime() + d * 86_400_000));
    for (const h of hours) {
      slots.push(fromIstDateTime(day, h).toISOString());
    }
  }
  return slots;
}

export default function BookPage() {
  const slots = upcomingIstDemoSlots();

  return (
    <div className="bg-grid min-h-[calc(100vh-4rem)]">
      <main className="mx-auto max-w-xl px-4 py-12 sm:px-6">
        <span className="inline-flex rounded-full bg-primary-50 px-3 py-1 text-xs font-medium text-primary-700">
          Free 1-on-1 Trial Class
        </span>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight text-ink">
          Book a free demo class
        </h1>
        <p className="mt-2 text-sm text-ink-muted">
          Pick a time that suits your child. We&rsquo;ll match an IITian or Ivy League mentor and
          send the Google Meet link.
        </p>

        <div className="mt-4 flex flex-wrap gap-3 text-xs font-medium text-ink-muted">
          {['100% free', 'Live 1-on-1 on Google Meet', 'No credit card needed'].map((item) => (
            <span key={item} className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1">
              <CheckIcon className="h-3.5 w-3.5 text-success" />
              {item}
            </span>
          ))}
        </div>

        <div className="mt-6 rounded-2xl border border-line bg-surface p-6 shadow-md sm:p-7">
          <BookForm slots={slots} />
        </div>
      </main>
    </div>
  );
}
