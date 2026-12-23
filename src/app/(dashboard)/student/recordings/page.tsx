import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

export default function StudentRecordingsPage() {
  // Student recording playback is temporarily hidden; only admins access recordings for now.
  redirect('/student');
}
