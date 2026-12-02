import React from 'react';
import type { AlertStatus } from '../engine';

interface CircularGaugeProps {
  title: string;
  subtitle?: string;
  progressPct: number;
  status: AlertStatus;
  currentLabel: string;
  targetLabel: string;
  footerLabel: string;
  badgeText?: string;
}

const STATUS_COLORS: Record<
  AlertStatus,
  {
    stroke: string;
    glow: string;
    badge: string;
    text: string;
  }
> = {
  ok: {
    stroke: '#10B981',
    glow: 'drop-shadow(0 0 8px rgba(16, 185, 129, 0.35))',
    badge:
      'bg-emerald-500/15 text-emerald-700 border-emerald-500/30 dark:text-emerald-300 dark:border-emerald-500/40',
    text: 'text-emerald-600 dark:text-emerald-400',
  },
  warning: {
    stroke: '#F59E0B',
    glow: 'drop-shadow(0 0 8px rgba(245, 158, 11, 0.4))',
    badge:
      'bg-amber-500/15 text-amber-800 border-amber-500/40 dark:text-amber-300 dark:border-amber-500/40',
    text: 'text-amber-600 dark:text-amber-400',
  },
  due: {
    stroke: '#EF4444',
    glow: 'drop-shadow(0 0 10px rgba(239, 68, 68, 0.45))',
    badge:
      'bg-red-500/15 text-red-700 border-red-500/40 dark:text-red-300 dark:border-red-500/40',
    text: 'text-red-600 dark:text-red-400',
  },
};

export const CircularGauge: React.FC<CircularGaugeProps> = ({
  title,
  subtitle,
  progressPct,
  status,
  currentLabel,
  targetLabel,
  footerLabel,
  badgeText,
}) => {
  const safePct = Number.isFinite(progressPct) ? Math.max(0, progressPct) : 0;
  const clampedVisualPct = Math.min(100, safePct);
  const size = 164;
  const strokeWidth = 12;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - clampedVisualPct / 100);
  const palette = STATUS_COLORS[status];

  return (
    <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition-colors dark:border-slate-800 dark:bg-[#111827]">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold tracking-tight text-slate-900 dark:text-slate-100">
            {title}
          </h3>
          {subtitle && (
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{subtitle}</p>
          )}
        </div>
        {badgeText && (
          <span
            className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide ${palette.badge}`}
          >
            {badgeText}
          </span>
        )}
      </div>

      <div className="my-4 flex flex-col items-center justify-center">
        <div className="relative flex items-center justify-center">
          <svg
            width={size}
            height={size}
            viewBox={`0 0 ${size} ${size}`}
            className="-rotate-90 transform"
            aria-label={`${title}: ${safePct.toFixed(0)}%`}
          >
            {/* Track */}
            <circle
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              strokeWidth={strokeWidth}
              className="stroke-slate-200 dark:stroke-slate-800"
            />
            {/* Progress Arc */}
            <circle
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke={palette.stroke}
              strokeWidth={strokeWidth}
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
              style={{
                transition: 'stroke-dashoffset 550ms cubic-bezier(0.22, 1, 0.36, 1)',
                filter: palette.glow,
              }}
            />
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
            <span
              className={`font-mono-metric text-3xl font-extrabold tracking-tight ${palette.text}`}
            >
              {safePct.toFixed(0)}%
            </span>
            <span className="mt-0.5 font-mono-metric text-xs font-semibold text-slate-700 dark:text-slate-300">
              {currentLabel}
            </span>
          </div>
        </div>
      </div>

      <div className="space-y-1.5 border-t border-slate-100 pt-3 text-xs dark:border-slate-800">
        <div className="flex items-center justify-between gap-2">
          <span className="text-slate-500 dark:text-slate-400">{targetLabel}</span>
          <span className={`font-mono-metric font-bold ${palette.text}`}>{footerLabel}</span>
        </div>
      </div>
    </div>
  );
};
