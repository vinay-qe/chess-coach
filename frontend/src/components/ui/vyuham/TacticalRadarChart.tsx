"use client";

export interface RadarAxis {
  label: string;
  /** Risk score 0–100 (higher = bigger blind spot / area needing focus) */
  score: number;
}

const DEFAULT_AXES: RadarAxis[] = [
  { label: "Hanging Pieces", score: 62 },
  { label: "Back-Rank", score: 54 },
  { label: "Pins & Skewers", score: 48 },
  { label: "Calculation Depth", score: 74 },
  { label: "Weak Squares", score: 44 },
];

/**
 * 5-Axis SVG Tactical Blind-Spot Radar (Wireframe 03).
 */
export function TacticalRadarChart({
  axes = DEFAULT_AXES,
  riskHeadline,
  hasRealData = false,
}: {
  axes?: RadarAxis[];
  riskHeadline: string;
  hasRealData?: boolean;
}) {
  const safeAxes = axes.length === 5 ? axes : DEFAULT_AXES;
  const cx = 130;
  const cy = 112;
  const maxR = 66;
  const rings = [0.25, 0.5, 0.75, 1];

  function pointFor(index: number, fraction: number): [number, number] {
    const angle = (-Math.PI / 2) + (index * 2 * Math.PI) / 5;
    return [
      cx + Math.cos(angle) * maxR * fraction,
      cy + Math.sin(angle) * maxR * fraction,
    ];
  }

  const dataPoints = safeAxes.map((axis, i) => {
    const clamped = Math.max(18, Math.min(100, axis.score)) / 100;
    return pointFor(i, clamped);
  });

  const polygonStr = dataPoints
    .map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`)
    .join(" ");

  const labelOffsets: { dx: number; dy: number; anchor: "middle" | "start" | "end" }[] = [
    { dx: 0, dy: -11, anchor: "middle" },
    { dx: 10, dy: 4, anchor: "start" },
    { dx: 8, dy: 14, anchor: "start" },
    { dx: -8, dy: 14, anchor: "end" },
    { dx: -10, dy: 4, anchor: "end" },
  ];

  return (
    <div className="flex flex-col items-center">
      <svg
        viewBox="0 0 260 218"
        className="h-48 w-full max-w-[270px]"
        role="img"
        aria-label={`Tactical blind-spot radar: ${riskHeadline}`}
      >
        {/* Concentric pentagon grid */}
        {rings.map((r) => {
          const pts = Array.from({ length: 5 }, (_, i) => pointFor(i, r))
            .map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`)
            .join(" ");
          return (
            <polygon
              key={r}
              points={pts}
              fill="none"
              stroke="#334155"
              strokeWidth="1"
            />
          );
        })}

        {/* Spokes */}
        {safeAxes.map((_, i) => {
          const [x, y] = pointFor(i, 1);
          return (
            <line
              key={i}
              x1={cx}
              y1={cy}
              x2={x}
              y2={y}
              stroke="#334155"
              strokeWidth="1"
            />
          );
        })}

        {/* Active Risk Polygon */}
        <polygon
          points={polygonStr}
          fill="rgba(245, 158, 11, 0.22)"
          stroke="#F59E0B"
          strokeWidth="2"
          strokeLinejoin="round"
        />

        {/* Vertex dots */}
        {dataPoints.map(([x, y], i) => (
          <circle
            key={i}
            cx={x}
            cy={y}
            r="3.5"
            fill="#F59E0B"
            stroke="#0F172A"
            strokeWidth="1.5"
          />
        ))}

        {/* Axis labels */}
        {safeAxes.map((axis, i) => {
          const [x, y] = pointFor(i, 1);
          const off = labelOffsets[i];
          return (
            <text
              key={axis.label}
              x={x + off.dx}
              y={y + off.dy}
              textAnchor={off.anchor}
              fill="#94A3B8"
              fontSize="9.5"
              fontWeight="600"
            >
              {axis.label}
            </text>
          );
        })}
      </svg>

      <p className="mt-1 text-center text-xs font-bold text-[#F8FAFC]">
        Risk Index: <span className="text-[#FBBF24]">{riskHeadline}</span>
      </p>
      {!hasRealData && (
        <p className="mt-0.5 text-center text-[11px] text-[#94A3B8]">
          Baseline profile · sync games to personalize
        </p>
      )}
    </div>
  );
}
