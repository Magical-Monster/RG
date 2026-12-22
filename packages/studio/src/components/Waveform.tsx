import { useMemo } from 'react';

interface WaveformProps {
  values?: number[];
  className?: string;
  color?: string;
  from?: number;
  to?: number;
}

function resample(values: number[], count: number): number[] {
  if (values.length === 0) return new Array<number>(count).fill(0.18);
  const result: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const start = Math.floor((i * values.length) / count);
    const end = Math.max(start + 1, Math.floor(((i + 1) * values.length) / count));
    let max = 0;
    for (let j = start; j < end && j < values.length; j += 1) max = Math.max(max, values[j] ?? 0);
    result.push(max);
  }
  return result;
}

/**
 * A compact SVG waveform. When from/to are provided they are normalized
 * 0..1 ranges of the source and let trimmed clips show the corresponding slice.
 */
export function Waveform({ values, className, color = 'currentColor', from = 0, to = 1 }: WaveformProps) {
  const path = useMemo(() => {
    if (!values || values.length === 0) return '';
    const start = Math.max(0, Math.min(1, from));
    const end = Math.max(start + 0.001, Math.min(1, to));
    const startIndex = Math.floor(start * values.length);
    const endIndex = Math.max(startIndex + 1, Math.ceil(end * values.length));
    const slice = values.slice(startIndex, endIndex);
    const bars = Math.max(24, Math.min(110, slice.length));
    const sampled = resample(slice, bars);
    const width = 100;
    const height = 32;
    const step = width / bars;
    const segments: string[] = [];
    sampled.forEach((value, index) => {
      const amplitude = Math.max(0.03, Math.min(1, value));
      const x = (index + 0.5) * step;
      const half = Math.max(0.6, amplitude * 14);
      segments.push(`M${x.toFixed(2)} ${(height / 2 - half).toFixed(2)}V${(height / 2 + half).toFixed(2)}`);
    });
    return segments.join('');
  }, [values, from, to]);

  if (!path) {
    return (
      <svg className={className} viewBox="0 0 100 32" preserveAspectRatio="none" aria-hidden="true">
        <line x1="1" y1="16" x2="99" y2="16" stroke={color} strokeWidth="1" strokeDasharray="2 3" opacity="0.35" />
      </svg>
    );
  }
  return (
    <svg className={className} viewBox="0 0 100 32" preserveAspectRatio="none" aria-hidden="true">
      <path d={path} fill="none" stroke={color} strokeWidth="1.25" strokeLinecap="round" />
    </svg>
  );
}
