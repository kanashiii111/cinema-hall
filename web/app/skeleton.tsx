export default function Skeleton({ label }: { label: string }) {
  return (
    <div role="status" className="loading-stack">
      <span className="sr-only">{label}</span>
      <div aria-hidden="true" className="skeleton" />
      <div aria-hidden="true" className="skeleton" />
      <div aria-hidden="true" className="skeleton" />
    </div>
  );
}
