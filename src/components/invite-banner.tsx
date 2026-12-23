import { CopyButton } from './copy-button';

export function InviteBanner({
  inviteUrl,
  email,
  emailed,
}: {
  inviteUrl?: string;
  email?: string;
  emailed?: string;
}) {
  if (!inviteUrl) return null;

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-success-line bg-success-soft p-4 text-sm text-success sm:flex-row sm:items-center sm:justify-between">
      <div>
        <div className="font-medium">
          {emailed === '1'
            ? `Invitation email sent to ${email ?? 'user'}.`
            : `Account ready for ${email ?? 'user'} (email not sent — copy the link below).`}
        </div>
        <div className="mt-0.5 max-w-xl truncate text-xs opacity-80">{inviteUrl}</div>
      </div>
      <CopyButton text={inviteUrl} label="Copy Invite Link" />
    </div>
  );
}
