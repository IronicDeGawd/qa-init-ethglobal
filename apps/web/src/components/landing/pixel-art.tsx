// Small pixel illustrations for the landing page cards, drawn as SVG squares. Decoration only (aria-hidden).
// Map key: "#" ink, "b" blue, "l" light blue, "w" white, anything else is empty.

const ART = {
  terminal: [
    "################",
    "#.b.b.b........#",
    "################",
    "#..............#",
    "#.bb...........#",
    "#..bb..........#",
    "#...bb.........#",
    "#..bb..........#",
    "#.bb...bbbbbb..#",
    "#..............#",
    "#..............#",
    "################",
  ],
  bug: [
    "...#........#...",
    "....#......#....",
    ".....#bbbb#.....",
    "....bbbbbbbb....",
    "#..bbbbbbbbbb..#",
    ".#.bbbbllbbbb.#.",
    "..#bbbbllbbbb#..",
    "...bbbbllbbbb...",
    "####bbbllbbb####",
    "...bbbbllbbbb...",
    "..#.bbbbbbbb.#..",
    ".#...bbbbbb...#.",
  ],
  replay: [
    "##########......",
    "#........#......",
    "#..bbbbbbbbbbbbb",
    "#..bwwwwwwwwwwwb",
    "#..bbbbbbbbbbbbb",
    "#..bbbbbwbbbbbbb",
    "##########wwbbbb",
    "...bbbbbbwwwbbbb",
    "...bbbbbbwwbbbbb",
    "...bbbbbbwbbbbbb",
    "...bbbbbbbbbbbbb",
    "...bbbbbbbbbbbbb",
  ],
  lock: [
    ".....######.....",
    "....##....##....",
    "....#......#....",
    "....#......#....",
    "..bbbbbbbbbbbb..",
    "..bbbbbbbbbbbb..",
    "..bbbbb##bbbbb..",
    "..bbbbb##bbbbb..",
    "..bbbbbb#bbbbb..",
    "..bbbbbb#bbbbb..",
    "..bbbbbbbbbbbb..",
    "..llllllllllll..",
  ],
  cursor: [
    "#...............",
    "##..............",
    "#b#.............",
    "#bb#............",
    "#bbb#...........",
    "#bbbb#..........",
    "#bbbbb#.........",
    "#bbbbbb#........",
    "#bbb####........",
    "#b#b#...........",
    "##..#b#.........",
    ".....##.........",
  ],
  coins: [
    ".....######.....",
    "...##bbbbbb##...",
    "..#bbbbllbbbb#..",
    ".#bbbllllllbbb#.",
    ".#bbbllbbbbbbb#.",
    ".#bbbbllllbbbb#.",
    ".#bbbbbbbllbbb#.",
    ".#bbbllllllbbb#.",
    "..#bbbbllbbbb#..",
    "...##bbbbbb##...",
    "...#llllllllll#.",
    ".....##########.",
  ],
} as const;

export type PixelName = keyof typeof ART;

const FILL: Record<string, string> = { "#": "var(--color-ink)", b: "var(--color-violet)", l: "#9aa8ff", w: "#ffffff" };

export function PixelArt({ name, size = 64 }: { name: PixelName; size?: number }) {
  const rows = ART[name];
  const w = rows[0].length;
  const h = rows.length;
  return (
    <svg aria-hidden viewBox={`0 0 ${w} ${h}`} width={size} height={(size * h) / w} shapeRendering="crispEdges" className="shrink-0">
      {rows.flatMap((row, y) =>
        [...row].map((ch, x) => (FILL[ch] ? <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill={FILL[ch]} /> : null)),
      )}
    </svg>
  );
}
