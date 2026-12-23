import Link from 'next/link';
import { requireRole } from '@/modules/identity/guards';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';

export const dynamic = 'force-dynamic';

export default async function TeacherRecordingGuidePage() {
  await requireRole('TEACHER');

  return (
    <div className="space-y-6">
      <PageHeader
        title="Recording & AI Notes Guide"
        description="Step-by-step instructions for recording your class, saving transcripts, and sending videos to Admin."
        action={
          <div className="flex flex-wrap gap-2">
            <Link href="/teacher/classes" className={buttonVariants({ size: 'sm' })}>
              Go to Classes &amp; Upload →
            </Link>
            <Link href="/teacher/recordings" className={buttonVariants({ size: 'sm', variant: 'outline' })}>
              All Recordings
            </Link>
          </div>
        }
      />

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <CardTitle>Step 1: Record Your Screen Once</CardTitle>
              <Badge variant="neutral">During Class</Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-2.5 text-sm text-ink-muted">
            <p>
              Record your screen and audio together in one file (no need to record audio separately).
            </p>
            <ul className="list-disc space-y-1.5 pl-5 text-xs">
              <li>
                <strong className="text-ink">Windows:</strong> Press <kbd className="rounded border border-line px-1">Win + Alt + R</kbd> (Xbox Game Bar) or use{' '}
                <strong className="text-ink">OBS Studio</strong> (free).
              </li>
              <li>
                <strong className="text-ink">Mac:</strong> Press <kbd className="rounded border border-line px-1">Cmd + Shift + 5</kbd> or use{' '}
                <strong className="text-ink">OBS Studio</strong>.
              </li>
              <li>
                <strong className="text-ink">Supported formats:</strong> <code>.mp4</code>, <code>.webm</code>, <code>.mov</code>.
              </li>
            </ul>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <CardTitle>Step 2: Save Class Transcript (.txt / .vtt)</CardTitle>
              <Badge variant="neutral">During Class</Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-2.5 text-sm text-ink-muted">
            <p>
              You do not need to type notes manually — let Google Meet captions save everything spoken automatically.
            </p>
            <ul className="list-disc space-y-1.5 pl-5 text-xs">
              <li>
                Turn on <strong className="text-ink">Live Captions (CC)</strong> inside Google Meet.
              </li>
              <li>
                Install <strong className="text-ink">TranscripTonic</strong> (100% free, open-source, unlimited) from the Chrome Web Store — it turns on captions and downloads a{' '}
                <code>.txt</code> file automatically when the Meet call ends.
              </li>
            </ul>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <CardTitle>Step 3: Upload Class Video</CardTitle>
              <Badge variant="warning">After Class</Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-2.5 text-sm text-ink-muted">
            <p>
              Do <strong className="text-ink">not</strong> upload class videos to your personal YouTube channel. Upload directly inside AlmaEd:
            </p>
            <ol className="list-decimal space-y-1.5 pl-5 text-xs">
              <li>
                Open{' '}
                <Link href="/teacher/classes" className="font-medium text-primary-600 hover:underline">
                  Classes &amp; Notes
                </Link>{' '}
                (or{' '}
                <Link href="/teacher/recordings" className="font-medium text-primary-600 hover:underline">
                  Recordings
                </Link>
                ) and find the started/past class.
              </li>
              <li>
                Select your <code>.mp4</code> / <code>.webm</code> / <code>.mov</code> file and click{' '}
                <strong className="text-ink">Upload Class Video</strong>.
              </li>
              <li>
                Wait for the progress bar to reach 100%. AlmaEd automatically queues it for Unlisted YouTube publishing
                and cleans up the temporary storage file once published.
              </li>
            </ol>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <CardTitle>Step 4: Generate AI Notes with Gemini</CardTitle>
              <Badge variant="success">Instant</Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-2.5 text-sm text-ink-muted">
            <p>
              On the same class card in{' '}
              <Link href="/teacher/classes" className="font-medium text-primary-600 hover:underline">
                Classes &amp; Notes
              </Link>
              :
            </p>
            <ol className="list-decimal space-y-1.5 pl-5 text-xs">
              <li>
                Expand <strong className="text-ink">Upload transcript (.txt / .vtt) to generate AI notes</strong>.
              </li>
              <li>
                Choose your <code>.txt</code> or <code>.vtt</code> file (or paste the transcript text directly).
              </li>
              <li>
                Click <strong className="text-ink">Generate AI Notes</strong> — AlmaEd automatically creates the summary, topics covered, and homework.
              </li>
            </ol>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Important Checklist &amp; Rules</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-xs text-ink-muted">
          <p>
            • <strong className="text-ink">Upload the same day:</strong> Because staged videos are automatically deleted after 24 hours, upload promptly after class so Admin has plenty of time to publish.
          </p>
          <p>
            • <strong className="text-ink">Large files (&gt; 300 MB) are supported:</strong> Videos upload directly to Cloudflare R2 from your browser — keep the tab open until the progress bar reaches 100%.
          </p>
          <p>
            • <strong className="text-ink">Student privacy:</strong> Admin publishes recordings as Unlisted on the official AlmaEd channel so students watch directly inside AlmaEd.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
