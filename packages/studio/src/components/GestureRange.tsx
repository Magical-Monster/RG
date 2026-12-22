import { useEditorStore } from '../store';

interface GestureRangeProps {
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
  ariaLabel: string;
  className?: string;
  disabled?: boolean;
}

/**
 * Range input whose drag/keyboard gesture becomes a single undo step:
 * pointerdown/focus starts a transient gesture, pointerup/blur commits it.
 */
export function GestureRange({ value, min, max, step, onChange, ariaLabel, className = '', disabled }: GestureRangeProps) {
  const beginGesture = useEditorStore((state) => state.beginGesture);
  const endGesture = useEditorStore((state) => state.endGesture);
  return (
    <input
      type="range"
      className={`range ${className}`}
      min={min}
      max={max}
      step={step}
      value={value}
      disabled={disabled}
      aria-label={ariaLabel}
      onPointerDown={beginGesture}
      onPointerUp={endGesture}
      onPointerCancel={endGesture}
      onKeyDown={beginGesture}
      onKeyUp={endGesture}
      onBlur={endGesture}
      onChange={(event) => onChange(Number(event.target.value))}
    />
  );
}
