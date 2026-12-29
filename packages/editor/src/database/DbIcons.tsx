/**
 * Crisp 1.6px-stroke vector SVG icons for all 12 database view types and inspector controls.
 * Zero emoji, zero single-character placeholders; inherits `currentColor` across all 14 themes.
 */

import type { DbViewType } from '@qipao/markdown';

interface IconProps {
  size?: number;
  className?: string;
}

function SvgBase({
  size = 16,
  className,
  children,
}: IconProps & { children: React.ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 18 18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
      style={{ display: 'block', flexShrink: 0 }}
    >
      {children}
    </svg>
  );
}

export function DbViewIcon({ type, size = 16, className }: IconProps & { type: DbViewType }) {
  switch (type) {
    case 'table':
      return (
        <SvgBase size={size} className={className}>
          <rect x="2.2" y="2.8" width="13.6" height="12.4" rx="2" />
          <line x1="2.2" y1="6.8" x2="15.8" y2="6.8" />
          <line x1="2.2" y1="11" x2="15.8" y2="11" />
          <line x1="7" y1="6.8" x2="7" y2="15.2" />
        </SvgBase>
      );
    case 'line':
      return (
        <SvgBase size={size} className={className}>
          <path d="M2.5 14.5h13" opacity="0.45" />
          <path d="M2.8 11.4 6.6 7.6l3.4 2.6 5.2-5.4" />
          <circle cx="6.6" cy="7.6" r="1.2" fill="currentColor" stroke="none" />
          <circle cx="10" cy="10.2" r="1.2" fill="currentColor" stroke="none" />
          <circle cx="15.2" cy="4.8" r="1.2" fill="currentColor" stroke="none" />
        </SvgBase>
      );
    case 'area':
      return (
        <SvgBase size={size} className={className}>
          <path
            d="M2.6 13.8V10l3.7-3.4 3.5 2.4 5.6-4.4v9.2Z"
            fill="currentColor"
            fillOpacity="0.18"
            stroke="none"
          />
          <path d="M2.6 10l3.7-3.4 3.5 2.4 5.6-4.4" />
          <path d="M2.5 14.2h13" opacity="0.45" />
        </SvgBase>
      );
    case 'bar':
      return (
        <SvgBase size={size} className={className}>
          <path d="M2.2 14.8h13.6" opacity="0.45" />
          <rect x="3.2" y="8.8" width="2.8" height="6" rx="0.8" fill="currentColor" fillOpacity="0.22" />
          <rect x="7.6" y="4.2" width="2.8" height="10.6" rx="0.8" fill="currentColor" fillOpacity="0.22" />
          <rect x="12" y="6.8" width="2.8" height="8" rx="0.8" fill="currentColor" fillOpacity="0.22" />
        </SvgBase>
      );
    case 'barh':
      return (
        <SvgBase size={size} className={className}>
          <path d="M3 2.5v13" opacity="0.45" />
          <rect x="3" y="3.6" width="8.5" height="2.6" rx="0.8" fill="currentColor" fillOpacity="0.22" />
          <rect x="3" y="7.7" width="12.2" height="2.6" rx="0.8" fill="currentColor" fillOpacity="0.22" />
          <rect x="3" y="11.8" width="6.2" height="2.6" rx="0.8" fill="currentColor" fillOpacity="0.22" />
        </SvgBase>
      );
    case 'scatter':
      return (
        <SvgBase size={size} className={className}>
          <path d="M2.6 2.8v12h12.6" opacity="0.45" />
          <circle cx="5.8" cy="11.2" r="1.5" fill="currentColor" fillOpacity="0.3" />
          <circle cx="8.6" cy="7.2" r="1.8" fill="currentColor" fillOpacity="0.3" />
          <circle cx="12.4" cy="9.6" r="1.3" fill="currentColor" fillOpacity="0.3" />
          <circle cx="13.4" cy="4.8" r="1.6" fill="currentColor" fillOpacity="0.3" />
        </SvgBase>
      );
    case 'pie':
      return (
        <SvgBase size={size} className={className}>
          <circle cx="9" cy="9" r="6.2" />
          <path d="M9 2.8V9l4.4 4.4" />
          <path d="M9 9L15.2 9" opacity="0.55" />
        </SvgBase>
      );
    case 'donut':
      return (
        <SvgBase size={size} className={className}>
          <circle cx="9" cy="9" r="6.2" />
          <circle cx="9" cy="9" r="2.8" />
          <line x1="9" y1="2.8" x2="9" y2="6.2" />
          <line x1="13.4" y1="13.4" x2="11" y2="11" />
        </SvgBase>
      );
    case 'kpi':
      return (
        <SvgBase size={size} className={className}>
          <rect x="2.2" y="3.2" width="13.6" height="11.6" rx="2.4" />
          <path d="M5 7.4h3.6" />
          <path d="M5 11.4l2.4-2 2.2 1.5 3.4-3.1" />
        </SvgBase>
      );
    case 'cards':
      return (
        <SvgBase size={size} className={className}>
          <rect x="2.3" y="2.6" width="5.6" height="5.6" rx="1.4" />
          <rect x="10.1" y="2.6" width="5.6" height="5.6" rx="1.4" />
          <rect x="2.3" y="9.8" width="5.6" height="5.6" rx="1.4" />
          <rect x="10.1" y="9.8" width="5.6" height="5.6" rx="1.4" />
        </SvgBase>
      );
    case 'kanban':
      return (
        <SvgBase size={size} className={className}>
          <rect x="2.2" y="2.8" width="3.7" height="12.2" rx="1" />
          <rect x="7.15" y="2.8" width="3.7" height="8.2" rx="1" />
          <rect x="12.1" y="2.8" width="3.7" height="10.2" rx="1" />
        </SvgBase>
      );
    case 'list':
      return (
        <SvgBase size={size} className={className}>
          <circle cx="3.6" cy="5" r="1.1" fill="currentColor" stroke="none" />
          <line x1="6.8" y1="5" x2="15.4" y2="5" />
          <circle cx="3.6" cy="9" r="1.1" fill="currentColor" stroke="none" />
          <line x1="6.8" y1="9" x2="15.4" y2="9" />
          <circle cx="3.6" cy="13" r="1.1" fill="currentColor" stroke="none" />
          <line x1="6.8" y1="13" x2="15.4" y2="13" />
        </SvgBase>
      );
  }
}

export function IconPlus({ size = 12, className }: IconProps) {
  return (
    <SvgBase size={size} className={className}>
      <path d="M9 3.6v10.8M3.6 9h10.8" />
    </SvgBase>
  );
}

export function IconClose({ size = 12, className }: IconProps) {
  return (
    <SvgBase size={size} className={className}>
      <path d="M4.6 4.6l8.8 8.8M13.4 4.6l-8.8 8.8" />
    </SvgBase>
  );
}

export function IconGripDots({ size = 13, className }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="currentColor"
      aria-hidden="true"
      className={className}
      style={{ display: 'block', flexShrink: 0 }}
    >
      <circle cx="5.5" cy="3.5" r="1.15" />
      <circle cx="10.5" cy="3.5" r="1.15" />
      <circle cx="5.5" cy="8" r="1.15" />
      <circle cx="10.5" cy="8" r="1.15" />
      <circle cx="5.5" cy="12.5" r="1.15" />
      <circle cx="10.5" cy="12.5" r="1.15" />
    </svg>
  );
}

export function IconTranspose({ size = 12, className }: IconProps) {
  return (
    <SvgBase size={size} className={className}>
      <path d="M3.2 6.2h11.2l-2.6-2.6" />
      <path d="M14.8 11.8H3.6l2.6 2.6" />
    </SvgBase>
  );
}

export function IconChevronRight({ size = 12, className }: IconProps) {
  return (
    <SvgBase size={size} className={className}>
      <path d="M6.8 4.4L11.4 9l-4.6 4.6" />
    </SvgBase>
  );
}

export function IconChevronLeft({ size = 12, className }: IconProps) {
  return (
    <SvgBase size={size} className={className}>
      <path d="M11.2 4.4L6.6 9l4.6 4.6" />
    </SvgBase>
  );
}

export function IconMore({ size = 14, className }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 18 18"
      fill="currentColor"
      aria-hidden="true"
      className={className}
      style={{ display: 'block', flexShrink: 0 }}
    >
      <circle cx="4" cy="9" r="1.4" />
      <circle cx="9" cy="9" r="1.4" />
      <circle cx="14" cy="9" r="1.4" />
    </svg>
  );
}

export function IconFilter({ size = 12, className }: IconProps) {
  return (
    <SvgBase size={size} className={className}>
      <path d="M2.6 4.2h12.8l-4.8 5.6v4.1l-3.2 1.3V9.8Z" />
    </SvgBase>
  );
}
