// Chart tokens for the dark UI. Categorical slots in fixed order (validated
// dark-mode palette); text stays in neutral ink, never the series colour.
export const SERIES = ['#3987e5', '#d95926', '#199e70', '#c98500'];
export const INK = { primary: '#f0efec', secondary: '#c3c2b7', muted: '#8f8e86', grid: '#3a3a37' };
export const SURFACE = '#1a1a19';

export const axisProps = {
  stroke: INK.muted,
  tick: { fill: INK.secondary, fontSize: 11 },
  tickLine: false,
} as const;

export const tooltipProps = {
  contentStyle: { background: SURFACE, border: `1px solid ${INK.grid}`, borderRadius: 6, fontSize: 12 },
  labelStyle: { color: INK.primary },
  itemStyle: { color: INK.secondary },
} as const;

/** Sequential blue for values: dark (low) to bright (high) on a dark surface. */
export function valueColor(t: number): string {
  const lo = [46, 66, 104];
  const hi = [140, 190, 245];
  const c = lo.map((l, i) => Math.round(l + (hi[i] - l) * Math.max(0, Math.min(1, t))));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

export function downloadFile(name: string, content: string, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}
