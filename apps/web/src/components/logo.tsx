// The qa-init mark: square brackets around a pixel tick, on a 16 by 16 grid. The brackets take the text colour;
// the tick is the accent unless `tick` says otherwise (for example white on a blue ground).
const TICK: ReadonlyArray<readonly [number, number]> = [
  [5, 8], [5, 9], [6, 9], [6, 10], [7, 10], [7, 11], [8, 9], [8, 10], [9, 8], [9, 9], [10, 7], [10, 8],
];

export function Mark({ className, tick = "var(--color-violet)" }: { className?: string; tick?: string }) {
  return (
    <svg viewBox="0 0 16 16" shapeRendering="crispEdges" aria-hidden className={className}>
      <path fill="currentColor" d="M1 2h4v2H3v8h2v2H1zM15 2h-4v2h2v8h-2v2h4z" />
      {TICK.map(([x, y]) => (
        <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill={tick} />
      ))}
    </svg>
  );
}
