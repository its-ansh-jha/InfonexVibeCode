/**
 * Globe with an upward arrow (Replit-style "publish/deploy" glyph).
 * Drawn to match lucide-react conventions: 24×24 viewBox, 2px round strokes,
 * currentColor — so it slots in anywhere a lucide icon is expected.
 */
export function GlobeUploadIcon({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <circle cx="12" cy="10" r="7.25" />
      <path d="M4.75 10h14.5" />
      <path d="M12 2.75a10.5 10.5 0 0 0 0 14.5 10.5 10.5 0 0 0 0-14.5" />
      <path d="M12 21.25V12" />
      <path d="m8.75 15.25 3.25-3.25 3.25 3.25" />
    </svg>
  );
}
