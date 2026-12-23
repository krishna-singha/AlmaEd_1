'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AI_LESSONS, type AiLesson } from '@/modules/ai-classes/curriculum';
import type { PracticeView } from '@/modules/ai-classes/practice';
import { buildBoardFromCommands, type SceneCommand } from '@/modules/ai-classes/scene';
import { AiWhiteboard } from '@/components/ai-whiteboard';
import { AlmoAvatar, type AlmoMood } from '@/components/almo-avatar';
import { AiRoughWorkPad } from '@/components/ai-rough-work';
import { AiMiniGames } from '@/components/ai-mini-games';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

interface TurnItem {
  id: string;
  question: string;
  answer: string;
  flagged: boolean;
}

interface WorkCheckResult {
  correct?: boolean;
  praise?: string;
  feedback?: string;
  nextStep?: string;
  error?: string;
}

export function AiClassroomClient({
  lesson,
  initialMastery,
  initialBeatId,
  initialChecks,
  initialPractice,
  initialTurns,
}: {
  lesson: AiLesson;
  initialMastery: Record<string, number>;
  initialBeatId: string;
  initialChecks: Record<string, boolean>;
  initialPractice: PracticeView | null;
  initialTurns: TurnItem[];
}) {
  const router = useRouter();
  const initialIndex = Math.max(
    0,
    lesson.beats.findIndex((b) => b.id === initialBeatId),
  );
  const [modeTab, setModeTab] = useState<'lesson' | 'practice' | 'games'>('lesson');
  const [almoMood, setAlmoMood] = useState<AlmoMood>('idle');
  const [beatIdx, setBeatIdx] = useState(initialIndex);
  const [checks, setChecks] = useState<Record<string, boolean>>(initialChecks);
  const [beatAnswer, setBeatAnswer] = useState('');
  const [beatFeedback, setBeatFeedback] = useState<string | null>(null);

  const [practice, setPractice] = useState<PracticeView | null>(initialPractice);
  const [practiceAnswer, setPracticeAnswer] = useState('');
  const [practiceLoading, setPracticeLoading] = useState(false);

  const [workChecking, setWorkChecking] = useState(false);
  const [workResult, setWorkResult] = useState<WorkCheckResult | null>(null);

  const [turns, setTurns] = useState<TurnItem[]>(initialTurns);
  const [sessionId, setSessionId] = useState<string | undefined>(undefined);
  const [doubtInput, setDoubtInput] = useState('');
  const [doubtLoading, setDoubtLoading] = useState(false);
  const [tutorScene, setTutorScene] = useState<SceneCommand[] | null>(null);
  const [voiceOn, setVoiceOn] = useState(false);
  const [listening, setListening] = useState(false);

  const beat = lesson.beats[beatIdx] ?? lesson.beats[0]!;
  const board = buildBoardFromCommands(tutorScene ?? beat.scene ?? []);

  function celebrate() {
    setAlmoMood('happy');
    setTimeout(() => setAlmoMood('idle'), 1500);
  }

  function speakText(text: string) {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.rate = 0.95;
    setAlmoMood('talking');
    u.onend = () => setAlmoMood('idle');
    u.onerror = () => setAlmoMood('idle');
    window.speechSynthesis.speak(u);
  }

  function startVoiceDoubt() {
    if (typeof window === 'undefined') return;
    const w = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        onresult: (ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onerror: () => void;
        onend: () => void;
        start: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        onresult: (ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onerror: () => void;
        onend: () => void;
        start: () => void;
      };
    };
    const Rec = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Rec) return;
    const rec = new Rec();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    setListening(true);
    setAlmoMood('thinking');
    rec.onresult = (ev) => {
      const transcript = ev.results?.[0]?.[0]?.transcript ?? '';
      if (transcript) setDoubtInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
    };
    rec.onerror = () => {
      setListening(false);
      setAlmoMood('idle');
    };
    rec.onend = () => {
      setListening(false);
      setAlmoMood('idle');
    };
    rec.start();
  }

  async function callApi(payload: Record<string, unknown>) {
    const res = await fetch('/api/ai-class', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lessonId: lesson.id, ...payload }),
    });
    const data = (await res.json()) as Record<string, unknown>;
    if (!res.ok) {
      throw new Error(String(data.error ?? 'Request failed'));
    }
    return data;
  }

  async function handleBeatCheck(e: React.FormEvent) {
    e.preventDefault();
    if (!beatAnswer.trim()) return;
    try {
      const res = await callApi({ action: 'checkBeat', beatId: beat.id, answer: beatAnswer });
      const ok = Boolean(res.correct);
      setChecks((prev) => ({ ...prev, [beat.id]: ok }));
      if (ok) celebrate();
      setBeatFeedback(ok ? 'Correct! Great job.' : 'Not quite — re-read the example above or ask Almo!');
    } catch (err) {
      setBeatFeedback(err instanceof Error ? err.message : 'Check failed');
    }
  }

  async function handleStartPractice() {
    setPracticeLoading(true);
    try {
      const res = await callApi({ action: 'startPractice' });
      setPractice(res.practice as PracticeView);
      setPracticeAnswer('');
    } finally {
      setPracticeLoading(false);
    }
  }

  async function handlePracticeSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!practice || !practiceAnswer.trim()) return;
    setPracticeLoading(true);
    try {
      const res = await callApi({
        action: 'practiceAnswer',
        attemptId: practice.attemptId,
        answer: practiceAnswer,
      });
      const next = res.practice as PracticeView;
      setPractice(next);
      if (next.solved) celebrate();
      if (next.solved || next.revealed) router.refresh();
    } finally {
      setPracticeLoading(false);
    }
  }

  async function handleHint() {
    if (!practice) return;
    setPracticeLoading(true);
    try {
      const res = await callApi({ action: 'practiceHint', attemptId: practice.attemptId });
      setPractice(res.practice as PracticeView);
    } finally {
      setPracticeLoading(false);
    }
  }

  async function handleShowMe() {
    if (!practice) return;
    setPracticeLoading(true);
    try {
      const res = await callApi({ action: 'practiceShowMe', attemptId: practice.attemptId });
      setPractice(res.practice as PracticeView);
      router.refresh();
    } finally {
      setPracticeLoading(false);
    }
  }

  async function handleAskDoubt(e: React.FormEvent) {
    e.preventDefault();
    const q = doubtInput.trim();
    if (!q || doubtLoading) return;
    setDoubtLoading(true);
    setAlmoMood('thinking');
    try {
      const res = await callApi({
        action: 'ask',
        beatId: beat.id,
        question: q,
        sessionId,
      });
      if (typeof res.sessionId === 'string') setSessionId(res.sessionId);
      const replyText = String(res.answer ?? '');
      if (Array.isArray(res.scene) && res.scene.length > 0) {
        setTutorScene(res.scene as SceneCommand[]);
        setModeTab('lesson');
      }
      if (voiceOn && replyText) speakText(replyText);
      else setAlmoMood('idle');
      setTurns((prev) => [
        ...prev,
        {
          id: `${Date.now()}`,
          question: q,
          answer: replyText,
          flagged: Boolean(res.flagged),
        },
      ]);
      setDoubtInput('');
    } catch {
      setAlmoMood('idle');
    } finally {
      setDoubtLoading(false);
    }
  }

  async function handleWorkCheck(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setWorkChecking(true);
    setWorkResult(null);
    setAlmoMood('thinking');
    try {
      const fd = new FormData();
      fd.set('photo', file);
      fd.set('note', practice?.question.prompt ?? beat.title);
      const res = await fetch('/api/ai-class/work-check', { method: 'POST', body: fd });
      const data = (await res.json()) as WorkCheckResult;
      setWorkResult(data);
      if (data.correct) celebrate();
      else setAlmoMood('idle');
    } catch {
      setWorkResult({ error: 'Failed to check photo.' });
      setAlmoMood('idle');
    } finally {
      setWorkChecking(false);
      e.target.value = '';
    }
  }

  return (
    <div className="space-y-6">
      {/* Almo Live Tutor Banner + Lesson Picker */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-line bg-surface p-4">
        <div className="flex items-center gap-4">
          <AlmoAvatar mood={almoMood} className="h-16 w-16 shrink-0" />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-bold text-ink">Almo · Interactive AI Tutor</span>
              <Badge variant={almoMood === 'talking' ? 'success' : almoMood === 'thinking' ? 'warning' : 'neutral'}>
                {almoMood === 'talking'
                  ? 'Speaking'
                  : almoMood === 'thinking'
                    ? 'Thinking'
                    : almoMood === 'happy'
                      ? 'Great job!'
                      : 'Ready'}
              </Badge>
            </div>
            <p className="mt-0.5 text-xs text-ink-muted">{lesson.description}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {AI_LESSONS.map((item) => (
            <Link
              key={item.id}
              href={`/student/ai-class?lesson=${encodeURIComponent(item.id)}`}
              className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                item.id === lesson.id
                  ? 'border-primary-600 bg-primary-600 text-white'
                  : 'border-line bg-surface text-ink-muted hover:text-ink'
              }`}
            >
              {item.title}
            </Link>
          ))}
        </div>
      </div>

      {/* Mastery Progress */}
      <Card>
        <CardHeader>
          <CardTitle>Concept Mastery — {lesson.title}</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid gap-3 sm:grid-cols-3">
            {lesson.concepts.map((c) => {
              const pct = Math.round((initialMastery[c.id] ?? 0.2) * 100);
              return (
                <div key={c.id} className="rounded-lg border border-line bg-surface-muted p-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-ink">{c.title}</span>
                    <Badge variant={pct >= 85 ? 'success' : pct >= 60 ? 'info' : 'neutral'}>
                      {pct}%
                    </Badge>
                  </div>
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-line">
                    <div
                      className="h-full bg-primary-600 transition-all"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {/* Mode Switcher */}
      <div className="flex flex-wrap gap-2">
        {([
          { id: 'lesson', label: 'Lesson & Whiteboard' },
          { id: 'practice', label: 'Practice, Scratchpad & Photo Check' },
          { id: 'games', label: 'Interactive Mini-Games' },
        ] as const).map((tab) => (
          <Button
            key={tab.id}
            type="button"
            size="sm"
            variant={modeTab === tab.id ? 'primary' : 'outline'}
            onClick={() => setModeTab(tab.id)}
          >
            {tab.label}
          </Button>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Left 2 cols: Lesson / Practice / Games */}
        <div className="space-y-6 lg:col-span-2">
          {modeTab === 'lesson' && (
            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle>{beat.title}</CardTitle>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant={voiceOn ? 'primary' : 'outline'}
                      onClick={() => {
                        const next = !voiceOn;
                        setVoiceOn(next);
                        if (next) speakText(`${beat.title}. ${beat.explanation}`);
                        else if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
                          window.speechSynthesis.cancel();
                          setAlmoMood('idle');
                        }
                      }}
                    >
                      {voiceOn ? 'Voice On' : 'Read Aloud'}
                    </Button>
                    <span className="text-xs text-ink-subtle">
                      Step {beatIdx + 1} of {lesson.beats.length}
                    </span>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-4 text-sm">
                <AiWhiteboard board={board} />
                {tutorScene && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => setTutorScene(null)}
                      className="text-xs font-medium text-primary-600 hover:underline"
                    >
                      Reset whiteboard to lesson diagram
                    </button>
                  </div>
                )}
                <p className="leading-relaxed text-ink">{beat.explanation}</p>
                <div className="rounded-lg border border-line bg-surface-muted p-3 text-xs text-ink-muted">
                  <strong className="text-ink">Example:</strong> {beat.example}
                </div>

                {beat.checkQuestion && (
                  <form onSubmit={handleBeatCheck} className="space-y-2 rounded-lg border border-line p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-ink">Quick Check:</span>
                      {checks[beat.id] !== undefined && (
                        <Badge variant={checks[beat.id] ? 'success' : 'warning'}>
                          {checks[beat.id] ? 'Checked ✓' : 'Try again'}
                        </Badge>
                      )}
                    </div>
                    <p className="text-xs text-ink-muted">{beat.checkQuestion}</p>
                    <div className="flex gap-2">
                      <input
                        value={beatAnswer}
                        onChange={(e) => setBeatAnswer(e.target.value)}
                        placeholder="Your answer..."
                        className="h-9 flex-1 rounded-lg border border-line-strong bg-surface px-3 text-xs text-ink"
                      />
                      <Button type="submit" size="sm" variant="secondary">
                        Check
                      </Button>
                    </div>
                    {beatFeedback && <p className="text-xs text-ink-muted">{beatFeedback}</p>}
                  </form>
                )}

                <div className="flex items-center justify-between pt-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={beatIdx === 0}
                    onClick={() => {
                      const prevIdx = Math.max(0, beatIdx - 1);
                      setBeatIdx(prevIdx);
                      setTutorScene(null);
                      setBeatAnswer('');
                      setBeatFeedback(null);
                      if (voiceOn) {
                        const b = lesson.beats[prevIdx];
                        if (b) speakText(`${b.title}. ${b.explanation}`);
                      }
                    }}
                  >
                    ← Previous
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={beatIdx >= lesson.beats.length - 1}
                    onClick={() => {
                      const nextIdx = Math.min(lesson.beats.length - 1, beatIdx + 1);
                      setBeatIdx(nextIdx);
                      setTutorScene(null);
                      setBeatAnswer('');
                      setBeatFeedback(null);
                      if (voiceOn) {
                        const b = lesson.beats[nextIdx];
                        if (b) speakText(`${b.title}. ${b.explanation}`);
                      }
                    }}
                  >
                    Next →
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}

          {modeTab === 'practice' && (
            <div className="space-y-6">
              <Card>
                <CardHeader>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <CardTitle>Adaptive Practice (Hint Ladder)</CardTitle>
                    {!practice && (
                      <Button type="button" size="sm" onClick={handleStartPractice} disabled={practiceLoading}>
                        {practiceLoading ? 'Loading…' : 'Start Practice'}
                      </Button>
                    )}
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  {!practice ? (
                    <p className="text-sm text-ink-muted">
                      Practice questions adapt to your weakest concept and unlock progressive hints step by step.
                    </p>
                  ) : (
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Badge variant="neutral">
                          Difficulty {practice.question.difficulty}/3 · Attempts: {practice.attempts}
                        </Badge>
                        {practice.solved && <Badge variant="success">Solved!</Badge>}
                        {practice.revealed && !practice.solved && <Badge variant="warning">Solution Revealed</Badge>}
                      </div>

                      <p className="text-sm font-medium text-ink">{practice.question.prompt}</p>

                      {practice.hintsShown.length > 0 && (
                        <div className="space-y-1.5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                          {practice.hintsShown.map((h, i) => (
                            <p key={i}>
                              <strong>Hint {i + 1}:</strong> {h}
                            </p>
                          ))}
                        </div>
                      )}

                      {practice.solution && (
                        <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
                          <strong>Explanation:</strong> {practice.solution}
                        </div>
                      )}

                      {!practice.solved && !practice.revealed ? (
                        <form onSubmit={handlePracticeSubmit} className="flex flex-wrap items-center gap-2">
                          <input
                            value={practiceAnswer}
                            onChange={(e) => setPracticeAnswer(e.target.value)}
                            placeholder="Type your answer..."
                            className="h-9 min-w-[180px] flex-1 rounded-lg border border-line-strong bg-surface px-3 text-xs text-ink"
                          />
                          <Button type="submit" size="sm" disabled={practiceLoading}>
                            Submit
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={practiceLoading || practice.hintLevel >= 3}
                            onClick={handleHint}
                          >
                            Hint ({practice.hintLevel}/3)
                          </Button>
                          {practice.canShowMe && (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              disabled={practiceLoading}
                              onClick={handleShowMe}
                            >
                              Show me
                            </Button>
                          )}
                        </form>
                      ) : (
                        <Button type="button" size="sm" onClick={handleStartPractice} disabled={practiceLoading}>
                          Next Practice Question →
                        </Button>
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>

              <AiRoughWorkPad />

              <Card>
                <CardHeader>
                  <CardTitle>Check My Work (Upload Notebook Photo)</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 text-xs">
                  <p className="text-ink-muted">
                    Upload a photo of your handwritten steps — Almo will check your working without storing the photo.
                  </p>
                  <input
                    type="file"
                    accept="image/*"
                    disabled={workChecking}
                    onChange={handleWorkCheck}
                    className="text-xs text-ink-muted file:mr-2 file:rounded file:border file:border-line file:bg-surface file:px-2.5 file:py-1 file:text-xs file:font-medium file:text-ink"
                  />
                  {workChecking && <p className="text-ink-subtle">Almo is checking your steps…</p>}
                  {workResult && (
                    <div
                      className={`rounded-lg border p-3 space-y-1 ${
                        workResult.error
                          ? 'border-red-200 bg-red-50 text-red-700'
                          : workResult.correct
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                            : 'border-amber-200 bg-amber-50 text-amber-900'
                      }`}
                    >
                      {workResult.error ? (
                        <p>{workResult.error}</p>
                      ) : (
                        <>
                          <p className="font-semibold">{workResult.praise}</p>
                          <p>{workResult.feedback}</p>
                          <p className="font-medium">Next step: {workResult.nextStep}</p>
                        </>
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          )}

          {modeTab === 'games' && (
            <Card>
              <CardHeader>
                <CardTitle>Interactive Maths Mini-Games</CardTitle>
              </CardHeader>
              <CardContent>
                <AiMiniGames onCelebrate={celebrate} />
              </CardContent>
            </Card>
          )}
        </div>

        {/* Right col: Ask Almo AI Tutor */}
        <Card className="flex flex-col">
          <CardHeader>
            <CardTitle>Ask Almo (AI Tutor)</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-1 flex-col justify-between gap-3">
            <div className="max-h-[460px] space-y-3 overflow-y-auto pr-1 text-xs">
              {turns.length === 0 ? (
                <p className="text-ink-subtle">
                  Stuck on &ldquo;{beat.title}&rdquo;? Ask Almo any question — Almo can even draw on the whiteboard!
                </p>
              ) : (
                turns.map((t) => (
                  <div key={t.id} className="space-y-1.5">
                    <div className="ml-6 rounded-lg bg-primary-600 px-3 py-2 text-white">
                      {t.question}
                    </div>
                    <div
                      className={`mr-6 rounded-lg border px-3 py-2 ${
                        t.flagged
                          ? 'border-amber-200 bg-amber-50 text-amber-900'
                          : 'border-line bg-surface-muted text-ink'
                      }`}
                    >
                      {t.answer}
                    </div>
                  </div>
                ))
              )}
            </div>

            <form onSubmit={handleAskDoubt} className="space-y-2 border-t border-line pt-3">
              <textarea
                rows={2}
                value={doubtInput}
                onChange={(e) => setDoubtInput(e.target.value)}
                placeholder="Ask a doubt about this lesson..."
                className="w-full rounded-lg border border-line-strong bg-surface p-2 text-xs text-ink placeholder:text-ink-subtle focus:border-primary-600 focus:outline-none"
              />
              <div className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={startVoiceDoubt}
                  disabled={listening || doubtLoading}
                >
                  {listening ? 'Listening…' : 'Speak'}
                </Button>
                <Button type="submit" size="sm" className="flex-1" disabled={doubtLoading}>
                  {doubtLoading ? 'Thinking…' : 'Ask Almo'}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
