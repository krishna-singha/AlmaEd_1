export function renderWaRecordingStaged(args: {
  teacherName: string;
  batchName: string;
  whenLabel: string;
  adminUrl: string;
}): string {
  return [
    `*AlmaED Recording Ready*`,
    `${args.teacherName} uploaded a class recording for *${args.batchName}* (${args.whenLabel}).`,
    `Please publish within 24 hours before staging expires:`,
    args.adminUrl,
  ].join('\n');
}
