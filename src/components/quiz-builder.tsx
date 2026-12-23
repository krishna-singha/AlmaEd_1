'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';

interface DraftQuestion {
  prompt: string;
  optA: string;
  optB: string;
  optC: string;
  optD: string;
  answer: number;
}

function emptyQuestion(): DraftQuestion {
  return { prompt: '', optA: '', optB: '', optC: '', optD: '', answer: 0 };
}

const inputClass =
  'h-9 w-full rounded-md border border-line-strong bg-surface px-3 text-sm text-ink placeholder:text-ink-subtle focus:border-primary-600 focus:outline-none';

export function QuizBuilder({
  batches,
  fixedBatchId,
  action,
}: {
  batches?: Array<{ id: string; name: string }>;
  fixedBatchId?: string;
  action: (formData: FormData) => Promise<void>;
}) {
  const [batchId, setBatchId] = useState(fixedBatchId ?? batches?.[0]?.id ?? '');
  const [title, setTitle] = useState('');
  const [questions, setQuestions] = useState<DraftQuestion[]>([emptyQuestion()]);

  function updateQuestion(idx: number, patch: Partial<DraftQuestion>) {
    setQuestions((prev) => prev.map((q, i) => (i === idx ? { ...q, ...patch } : q)));
  }

  function addQuestion() {
    if (questions.length >= 25) return;
    setQuestions((prev) => [...prev, emptyQuestion()]);
  }

  function removeQuestion(idx: number) {
    if (questions.length <= 1) return;
    setQuestions((prev) => prev.filter((_, i) => i !== idx));
  }

  const normalizedQuestions = questions
    .map((q) => {
      const options = [q.optA, q.optB, q.optC, q.optD].map((o) => o.trim()).filter(Boolean);
      const safeAns = q.answer >= 0 && q.answer < options.length ? q.answer : 0;
      return {
        prompt: q.prompt.trim(),
        options,
        answer: safeAns,
      };
    })
    .filter((q) => q.prompt.length > 0 && q.options.length >= 2);

  const canSubmit =
    Boolean(fixedBatchId || batchId) &&
    title.trim().length > 0 &&
    normalizedQuestions.length === questions.length;

  return (
    <form action={action} className="space-y-4">
      {fixedBatchId ? (
        <input type="hidden" name="batchId" value={fixedBatchId} />
      ) : null}
      <input
        type="hidden"
        name="questionsJson"
        value={JSON.stringify(normalizedQuestions)}
      />

      <div className="grid gap-3 sm:grid-cols-2">
        {!fixedBatchId && batches && (
          <div>
            <label className="mb-1 block text-xs font-medium text-ink-muted">Batch</label>
            <select
              name="batchId"
              value={batchId}
              onChange={(e) => setBatchId(e.target.value)}
              required
              className={inputClass}
            >
              <option value="">Select batch…</option>
              {batches.map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </select>
          </div>
        )}
        <div className={fixedBatchId ? 'sm:col-span-2' : ''}>
          <label className="mb-1 block text-xs font-medium text-ink-muted">Quiz Title</label>
          <input
            name="title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Chapter 4 Practice Quiz"
            required
            className={inputClass}
          />
        </div>
      </div>

      <div className="space-y-3">
        {questions.map((q, idx) => (
          <div
            key={idx}
            className="space-y-2.5 rounded-lg border border-line bg-surface-muted/30 p-3.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                Question {idx + 1}
              </span>
              {questions.length > 1 && (
                <button
                  type="button"
                  onClick={() => removeQuestion(idx)}
                  className="text-xs font-medium text-danger hover:underline"
                >
                  Remove
                </button>
              )}
            </div>

            <input
              type="text"
              value={q.prompt}
              onChange={(e) => updateQuestion(idx, { prompt: e.target.value })}
              placeholder={`Enter question ${idx + 1} prompt…`}
              required
              className={inputClass}
            />

            <div className="grid gap-2 sm:grid-cols-2">
              <input
                type="text"
                value={q.optA}
                onChange={(e) => updateQuestion(idx, { optA: e.target.value })}
                placeholder="Option A"
                required
                className={inputClass}
              />
              <input
                type="text"
                value={q.optB}
                onChange={(e) => updateQuestion(idx, { optB: e.target.value })}
                placeholder="Option B"
                required
                className={inputClass}
              />
              <input
                type="text"
                value={q.optC}
                onChange={(e) => updateQuestion(idx, { optC: e.target.value })}
                placeholder="Option C (optional)"
                className={inputClass}
              />
              <input
                type="text"
                value={q.optD}
                onChange={(e) => updateQuestion(idx, { optD: e.target.value })}
                placeholder="Option D (optional)"
                className={inputClass}
              />
            </div>

            <div className="flex items-center gap-2">
              <label className="text-xs font-medium text-ink-muted">Correct Answer:</label>
              <select
                value={q.answer}
                onChange={(e) => updateQuestion(idx, { answer: Number(e.target.value) })}
                className="h-8 rounded-md border border-line-strong bg-surface px-2.5 text-xs text-ink"
              >
                <option value={0}>Option A</option>
                <option value={1}>Option B</option>
                <option value={2}>Option C</option>
                <option value={3}>Option D</option>
              </select>
            </div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={addQuestion}
          disabled={questions.length >= 25}
        >
          + Add Question ({questions.length}/25)
        </Button>
        <Button type="submit" disabled={!canSubmit}>
          Publish Quiz ({normalizedQuestions.length} {normalizedQuestions.length === 1 ? 'question' : 'questions'})
        </Button>
      </div>
    </form>
  );
}
