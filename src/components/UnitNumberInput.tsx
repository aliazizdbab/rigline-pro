import React, { useEffect, useRef, useState } from 'react';
import { fromCanonical, toCanonical, type QuantityKind, type UnitSystem } from '../engine';

interface UnitNumberInputProps {
  canonicalValue: number;
  kind?: QuantityKind;
  unitSystem: UnitSystem;
  decimals?: number;
  onCanonicalChange: (canonicalValue: number) => void;
  min?: number;
  max?: number;
  step?: string | number;
  disabled?: boolean;
  required?: boolean;
  className?: string;
  placeholder?: string;
  'aria-label'?: string;
}

function formatForInput(val: number, decimals: number): string {
  if (!Number.isFinite(val)) return '0';
  return Number(val.toFixed(decimals)).toString();
}

/**
 * Lossless unit-aware numeric input:
 * - Stores/emits canonical US Oilfield values while displaying the active unit system.
 * - Keeps raw typing buffer while focused so decimal points (e.g. "1.25", "10.") and
 *   clearing fields never jump the cursor or strip trailing dots.
 * - Immediately resyncs when `unitSystem` toggles or external canonical values update
 *   (e.g. loading a BHA preset or applying API RP 9B recommendations).
 */
export const UnitNumberInput: React.FC<UnitNumberInputProps> = ({
  canonicalValue,
  kind,
  unitSystem,
  decimals = 2,
  onCanonicalChange,
  min,
  max,
  step = 'any',
  disabled = false,
  required = false,
  className = '',
  placeholder,
  'aria-label': ariaLabel,
}) => {
  const displayFromCanonical = (val: number) =>
    kind ? fromCanonical(val, kind, unitSystem) : val;

  const [text, setText] = useState<string>(() =>
    formatForInput(displayFromCanonical(canonicalValue), decimals),
  );
  const focusedRef = useRef(false);
  const lastEmittedRef = useRef<number>(canonicalValue);

  // Sync display string whenever unitSystem changes OR canonicalValue changes externally
  useEffect(() => {
    const isExternalChange = Math.abs(canonicalValue - lastEmittedRef.current) > 1e-6;
    if (!focusedRef.current || isExternalChange) {
      setText(formatForInput(displayFromCanonical(canonicalValue), decimals));
      lastEmittedRef.current = canonicalValue;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canonicalValue, unitSystem, kind, decimals]);

  // Always re-format immediately when unitSystem toggles
  useEffect(() => {
    setText(formatForInput(displayFromCanonical(canonicalValue), decimals));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unitSystem]);

  return (
    <input
      type="number"
      inputMode="decimal"
      step={step}
      min={min}
      max={max}
      disabled={disabled}
      required={required}
      placeholder={placeholder}
      aria-label={ariaLabel}
      value={text}
      onFocus={() => {
        focusedRef.current = true;
      }}
      onBlur={() => {
        focusedRef.current = false;
        setText(formatForInput(displayFromCanonical(canonicalValue), decimals));
      }}
      onChange={(e) => {
        const raw = e.target.value;
        setText(raw);
        const parsed = Number.parseFloat(raw);
        if (Number.isFinite(parsed)) {
          const nextCanonical = kind ? toCanonical(parsed, kind, unitSystem) : parsed;
          lastEmittedRef.current = nextCanonical;
          onCanonicalChange(nextCanonical);
        } else if (raw === '') {
          lastEmittedRef.current = 0;
          onCanonicalChange(0);
        }
      }}
      className={className}
    />
  );
};
