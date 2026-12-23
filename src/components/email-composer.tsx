'use client';

import { useMemo, useState } from 'react';
import type { Role } from '@prisma/client';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { renderMessageEmail } from '@/modules/comms/email-template';

export interface EmailContact {
  id: string;
  name: string;
  email: string;
  role: Role;
  optedOut?: boolean;
}

export interface EmailBatchGroup {
  id: string;
  name: string;
  studentEmails: string[];
}

interface RecipientItem {
  email: string;
  label: string;
  role?: Role;
  optedOut?: boolean;
}

const TEMPLATES: Array<{
  id: string;
  label: string;
  adminOnly?: boolean;
  subject: string;
  body: string;
}> = [
  { id: 'blank', label: 'Blank / Custom', subject: '', body: '' },
  {
    id: 'reminder',
    label: 'Class Reminder',
    subject: 'Upcoming Class Reminder — AlmaED',
    body: 'Hi,\n\nThis is a quick reminder about your upcoming live class on AlmaED.\nPlease join 5 minutes early with your notebook and stable internet.\n\nSee you in class!',
  },
  {
    id: 'homework',
    label: 'Homework & Notes',
    subject: 'Class Notes & Practice Assignment',
    body: 'Hi,\n\nGreat session today! We have uploaded the latest class notes and practice assignment in your AlmaED batch portal.\nPlease review them before your next class.',
  },
  {
    id: 'schedule',
    label: 'Schedule Update',
    subject: 'Important Class Schedule Update',
    body: 'Hi,\n\nPlease check your AlmaED calendar for an update to your upcoming class schedule.\nLet us know if you need any assistance.',
  },
  {
    id: 'fee',
    label: 'Fee / Payment Notice',
    adminOnly: true,
    subject: 'Tuition Fee Update — AlmaED',
    body: 'Hi,\n\nA tuition fee request has been updated on your AlmaED portal. Please review and complete the payment at your earliest convenience.',
  },
];

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function EmailComposer({
  mode,
  senderName,
  senderRoleLabel,
  contacts,
  batches,
  action,
}: {
  mode: 'ADMIN' | 'TEACHER';
  senderName: string;
  senderRoleLabel: string;
  contacts: EmailContact[];
  batches: EmailBatchGroup[];
  action: (formData: FormData) => Promise<void>;
}) {
  const [recipients, setRecipients] = useState<RecipientItem[]>([]);
  const [search, setSearch] = useState('');
  const [customEmail, setCustomEmail] = useState('');
  const [customError, setCustomError] = useState<string | null>(null);
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [signature, setSignature] = useState(`${senderName}\n${senderRoleLabel}, AlmaED`);
  const [showPreview, setShowPreview] = useState(false);

  const selectedEmails = useMemo(
    () => new Set(recipients.map((r) => r.email.toLowerCase())),
    [recipients],
  );

  function addRecipients(items: RecipientItem[]) {
    setRecipients((prev) => {
      const seen = new Set(prev.map((p) => p.email.toLowerCase()));
      const next = [...prev];
      for (const item of items) {
        const lower = item.email.toLowerCase().trim();
        if (!lower || seen.has(lower)) continue;
        seen.add(lower);
        next.push({ ...item, email: lower });
      }
      return next;
    });
  }

  function removeRecipient(email: string) {
    setRecipients((prev) => prev.filter((r) => r.email !== email));
  }

  function addRoleGroup(role: Role) {
    const matching = contacts
      .filter((c) => c.role === role && !c.optedOut)
      .map((c) => ({ email: c.email, label: c.name, role: c.role, optedOut: c.optedOut }));
    addRecipients(matching);
  }

  function addAllActive() {
    const matching = contacts
      .filter((c) => !c.optedOut)
      .map((c) => ({ email: c.email, label: c.name, role: c.role, optedOut: c.optedOut }));
    addRecipients(matching);
  }

  function addBatchGroup(batchId: string) {
    const batch = batches.find((b) => b.id === batchId);
    if (!batch) return;
    const contactByEmail = new Map(contacts.map((c) => [c.email.toLowerCase(), c]));
    const items: RecipientItem[] = batch.studentEmails
      .map((em) => {
        const c = contactByEmail.get(em.toLowerCase());
        return {
          email: em.toLowerCase(),
          label: c?.name ?? em,
          role: c?.role,
          optedOut: c?.optedOut,
        };
      })
      .filter((i) => !i.optedOut);
    addRecipients(items);
  }

  function handleAddCustom() {
    const parts = customEmail
      .split(/[\s,;]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (parts.length === 0) return;

    const invalid = parts.filter((p) => !EMAIL_RE.test(p));
    if (invalid.length > 0) {
      setCustomError(`Invalid email: ${invalid.join(', ')}`);
      return;
    }

    setCustomError(null);
    const contactByEmail = new Map(contacts.map((c) => [c.email.toLowerCase(), c]));
    addRecipients(
      parts.map((em) => {
        const c = contactByEmail.get(em);
        return { email: em, label: c?.name ?? em, role: c?.role, optedOut: c?.optedOut };
      }),
    );
    setCustomEmail('');
  }

  const filteredContacts = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q
      ? contacts.filter(
          (c) =>
            c.name.toLowerCase().includes(q) ||
            c.email.toLowerCase().includes(q) ||
            c.role.toLowerCase().includes(q),
        )
      : contacts;
    return list.slice(0, 24);
  }, [contacts, search]);

  const roleCounts = useMemo(() => {
    let students = 0;
    let teachers = 0;
    let guardians = 0;
    for (const c of contacts) {
      if (c.optedOut) continue;
      if (c.role === 'STUDENT') students += 1;
      else if (c.role === 'TEACHER') teachers += 1;
      else if (c.role === 'GUARDIAN') guardians += 1;
    }
    return { students, teachers, guardians, total: students + teachers + guardians };
  }, [contacts]);

  const availableTemplates = TEMPLATES.filter((t) => mode === 'ADMIN' || !t.adminOnly);

  return (
    <form action={action} className="space-y-5">
      <input
        type="hidden"
        name="recipientsJson"
        value={JSON.stringify(recipients.map((r) => r.email))}
      />

      {/* Quick Audience Selection */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
            Quick Add Recipients
          </label>
          {recipients.length > 0 && (
            <button
              type="button"
              onClick={() => setRecipients([])}
              className="text-xs font-medium text-danger hover:underline"
            >
              Clear all ({recipients.length})
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => addRoleGroup('STUDENT')}
            disabled={roleCounts.students === 0}
          >
            + {mode === 'ADMIN' ? 'All Students' : 'My Students'} ({roleCounts.students})
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => addRoleGroup('GUARDIAN')}
            disabled={roleCounts.guardians === 0}
          >
            + {mode === 'ADMIN' ? 'All Guardians' : "Students' Guardians"} ({roleCounts.guardians})
          </Button>
          {mode === 'ADMIN' && (
            <>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => addRoleGroup('TEACHER')}
                disabled={roleCounts.teachers === 0}
              >
                + All Teachers ({roleCounts.teachers})
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={addAllActive}
                disabled={roleCounts.total === 0}
              >
                + Everyone ({roleCounts.total})
              </Button>
            </>
          )}

          {batches.length > 0 && (
            <select
              aria-label="Add students from batch"
              defaultValue=""
              onChange={(e) => {
                if (e.target.value) {
                  addBatchGroup(e.target.value);
                  e.target.value = '';
                }
              }}
              className="h-8 rounded-md border border-line-strong bg-surface px-2.5 text-xs text-ink"
            >
              <option value="">+ Add by Batch…</option>
              {batches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.studentEmails.length})
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* Selected Recipient Chips */}
      <div className="rounded-lg border border-line bg-surface-muted/40 p-3">
        <div className="mb-2 text-xs font-medium text-ink-muted">
          Selected Recipients ({recipients.length})
        </div>
        {recipients.length === 0 ? (
          <p className="text-xs text-ink-subtle">
            No recipients selected yet. Use quick-add buttons, search the directory below, or add external emails.
          </p>
        ) : (
          <div className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto">
            {recipients.map((r) => (
              <span
                key={r.email}
                className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 text-xs text-ink"
              >
                <span className="font-medium">{r.label !== r.email ? r.label : r.email}</span>
                {r.label !== r.email && (
                  <span className="text-[11px] text-ink-subtle">({r.email})</span>
                )}
                {r.optedOut && <Badge variant="warning">Opted out</Badge>}
                <button
                  type="button"
                  onClick={() => removeRecipient(r.email)}
                  className="ml-0.5 text-ink-subtle hover:text-danger"
                  aria-label={`Remove ${r.email}`}
                >
                  ✕
                </button>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Search DB Contacts & Add Custom External Email */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-2">
          <label className="block text-xs font-medium text-ink-muted">
            Search Directory (Students, Guardians{mode === 'ADMIN' ? ', Teachers' : ''})
          </label>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name or email…"
            className="h-9 w-full rounded-md border border-line-strong bg-surface px-3 text-sm text-ink placeholder:text-ink-subtle focus:border-primary-600 focus:outline-none"
          />
          <div className="max-h-44 divide-y divide-line overflow-y-auto rounded-md border border-line bg-surface">
            {filteredContacts.length === 0 ? (
              <div className="p-3 text-xs text-ink-subtle">No matching contacts found.</div>
            ) : (
              filteredContacts.map((c) => {
                const isAdded = selectedEmails.has(c.email.toLowerCase());
                return (
                  <button
                    key={c.id}
                    type="button"
                    disabled={isAdded}
                    onClick={() =>
                      addRecipients([
                        { email: c.email, label: c.name, role: c.role, optedOut: c.optedOut },
                      ])
                    }
                    className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition-colors hover:bg-surface-muted/60 disabled:opacity-50"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium text-ink">{c.name}</div>
                      <div className="truncate text-[11px] text-ink-subtle">{c.email}</div>
                    </div>
                    <div className="flex flex-none items-center gap-1.5">
                      {c.optedOut && <Badge variant="warning">Opted out</Badge>}
                      <Badge variant="neutral">{c.role}</Badge>
                      <span className="text-[11px] font-medium text-primary-600">
                        {isAdded ? 'Added' : '+ Add'}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        <div className="space-y-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-ink-muted">
              Add External / Other Emails
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={customEmail}
                onChange={(e) => setCustomEmail(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddCustom();
                  }
                }}
                placeholder="parent@gmail.com, other@domain.com"
                className="h-9 flex-1 rounded-md border border-line-strong bg-surface px-3 text-sm text-ink placeholder:text-ink-subtle focus:border-primary-600 focus:outline-none"
              />
              <Button type="button" variant="secondary" size="sm" onClick={handleAddCustom}>
                Add
              </Button>
            </div>
            {customError && <p className="mt-1 text-xs text-danger">{customError}</p>}
            <p className="mt-1 text-[11px] text-ink-subtle">
              Separate multiple external emails with commas or spaces.
            </p>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-ink-muted">
              Email Template Preset
            </label>
            <select
              defaultValue="blank"
              onChange={(e) => {
                const tpl = availableTemplates.find((t) => t.id === e.target.value);
                if (!tpl || tpl.id === 'blank') return;
                setSubject(tpl.subject);
                setMessage(tpl.body);
              }}
              className="h-9 w-full rounded-md border border-line-strong bg-surface px-3 text-sm text-ink"
            >
              {availableTemplates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Subject, Message & Signature */}
      <div className="space-y-3">
        <div>
          <label className="mb-1 block text-xs font-medium text-ink-muted">Subject</label>
          <input
            name="subject"
            type="text"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="Write a clear email subject…"
            required
            className="h-9 w-full rounded-md border border-line-strong bg-surface px-3 text-sm text-ink placeholder:text-ink-subtle focus:border-primary-600 focus:outline-none"
          />
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-ink-muted">Message</label>
          <textarea
            name="message"
            rows={5}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Write your message…"
            required
            className="w-full rounded-md border border-line-strong bg-surface p-3 text-sm text-ink placeholder:text-ink-subtle focus:border-primary-600 focus:outline-none"
          />
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-ink-muted">
            Email Signature
          </label>
          <textarea
            name="signature"
            rows={2}
            value={signature}
            onChange={(e) => setSignature(e.target.value)}
            placeholder="Your name & role signature…"
            className="w-full rounded-md border border-line-strong bg-surface p-2.5 text-sm text-ink placeholder:text-ink-subtle focus:border-primary-600 focus:outline-none"
          />
        </div>
      </div>

      {/* Actions & Live Branded Preview */}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="submit"
          disabled={recipients.length === 0 || !subject.trim() || !message.trim()}
        >
          Send Email ({recipients.length})
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={() => setShowPreview((v) => !v)}
        >
          {showPreview ? 'Hide Branded Preview' : 'Preview Branded Email'}
        </Button>
      </div>

      {showPreview && (
        <div className="overflow-hidden rounded-xl border border-line bg-[#f4f6f9] p-3">
          <iframe
            title="Branded email preview"
            sandbox=""
            srcDoc={
              renderMessageEmail({
                baseUrl: typeof window !== 'undefined' ? window.location.origin : undefined,
                subject: subject.trim() || 'Email Subject',
                body: message.trim() || 'Your email message will appear here…',
                senderName,
                senderRoleLabel,
                signature,
              }).html
            }
            className="h-[540px] w-full rounded-lg border border-line bg-white"
          />
        </div>
      )}
    </form>
  );
}
