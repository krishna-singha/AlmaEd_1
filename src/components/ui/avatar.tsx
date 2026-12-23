export function Avatar({ name }: { name: string }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');

  return (
    <span className="inline-flex h-8 w-8 flex-none items-center justify-center rounded-full bg-primary-100 text-xs font-semibold text-primary-700">
      {initials || 'A'}
    </span>
  );
}
