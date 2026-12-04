import type { ReactNode } from 'react'
import type { ToolId } from './catalog'

const dot = (cx: number, cy: number, r = 1.6) => <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r={r} />

const TOOL_ICONS: Record<string, ReactNode> = {
  crosshair: <><path d="M10 2.5v5M10 12.5v5M2.5 10h5M12.5 10h5" /><circle cx="10" cy="10" r=".6" fill="currentColor" /></>,
  dot: <circle cx="10" cy="10" r="2.6" fill="currentColor" />,
  eraser: <><path d="M3.8 12.2 11 5l4 4-7.2 7.2H5.6z" /><path d="M8.4 7.6l4 4M8.5 16.2H16" /></>,
  'trend-line': <><path d="M5.2 14.8 14.8 5.2" />{dot(4.4, 15.6)}{dot(15.6, 4.4)}</>,
  ray: <><path d="M5 15 17.5 5.2M13.8 4.8h3.9v3.9" />{dot(4.4, 15.6)}</>,
  'extended-line': <><path d="M2.5 17.5l15-15" />{dot(7.2, 12.8)}{dot(12.8, 7.2)}</>,
  'horizontal-line': <><path d="M2.5 10h15" />{dot(10, 10)}</>,
  'horizontal-ray': <><path d="M5.8 10h11.7M15 7.5l2.5 2.5-2.5 2.5" />{dot(4.4, 10)}</>,
  'vertical-line': <><path d="M10 2.5v15" />{dot(10, 10)}</>,
  'parallel-channel': <><path d="M3 12.5 13 4M7 17l10-8.5" /><path d="M3 12.5 7 17M13 4l4 4.5" opacity=".45" /></>,
  'fib-retracement': <><path d="M3 4.5h14M3 8.5h14M3 12.5h14M3 16.5h14" opacity=".55" /><path d="M5 16.5 15 4.5" />{dot(5, 16.5, 1.3)}{dot(15, 4.5, 1.3)}</>,
  'trend-based-fib-extension': <><path d="M2.8 16 6.5 8l3.5 4" />{dot(2.8, 16, 1.2)}{dot(6.5, 8, 1.2)}{dot(10, 12, 1.2)}<path d="M11.5 4.5h6M11.5 8.5h6M11.5 12.5h6" opacity=".55" /></>,
  'long-position': <><rect x="3.5" y="3.5" width="13" height="13" rx="1.5" /><path d="M3.5 10h13" opacity=".55" /><path d="M10 15V11.2M7.9 12.9 10 10.8l2.1 2.1" /></>,
  'short-position': <><rect x="3.5" y="3.5" width="13" height="13" rx="1.5" /><path d="M3.5 10h13" opacity=".55" /><path d="M10 5v3.8M7.9 7.1 10 9.2l2.1-2.1" /></>,
  'price-range': <><path d="M10 3.5v13M7.2 6.3 10 3.5l2.8 2.8M7.2 13.7 10 16.5l2.8-2.8M5 3.5h10M5 16.5h10" /></>,
  'date-range': <><path d="M3.5 10h13M6.3 7.2 3.5 10l2.8 2.8M13.7 7.2l2.8 2.8-2.8 2.8M3.5 5v10M16.5 5v10" /></>,
  rectangle: <rect x="3.5" y="5" width="13" height="10" rx="1.2" />,
  circle: <circle cx="10" cy="10" r="6.6" />,
  ellipse: <ellipse cx="10" cy="10" rx="7.4" ry="4.8" />,
  brush: <><path d="M15.2 3.6l1.2 1.2-8 8-2.6.9.9-2.6z" /><path d="M3.8 17c2.6.2 3.6-1.2 5.6-1.2" /></>,
  arrow: <path d="M4.5 15.5 15.5 4.5M8.5 4.5h7v7" />,
  text: <path d="M4.5 5V4h11v1M10 4v12M7.6 16h4.8" />,
  callout: <path d="M3.5 4.5h13v8.5H9.4L5.5 16.2V13H3.5z" />,
}

const UTIL_ICONS = {
  chevron: <path d="M3.5 4 6 6.5 8.5 4" />,
  magnet: <><path d="M5 3v7.2a5 5 0 0 0 10 0V3" /><path d="M5 6.6h3.4M11.6 6.6H15" /></>,
  'magnet-off': <><path d="M5 3v7.2a5 5 0 0 0 10 0V3" /><path d="M5 6.6h3.4M11.6 6.6H15" /><path d="M3 17 17 3" opacity=".9" /></>,
  stay: <><path d="M4.5 9V8a3 3 0 0 1 3-3h8M13 2.4 15.6 5 13 7.6" /><path d="M15.5 11v1a3 3 0 0 1-3 3h-8M7 12.4 4.4 15 7 17.6" /></>,
  eye: <><path d="M2.5 10S5.2 5 10 5s7.5 5 7.5 5-2.7 5-7.5 5-7.5-5-7.5-5Z" /><circle cx="10" cy="10" r="2.2" /></>,
  'eye-off': <><path d="M8.2 5.2A7.6 7.6 0 0 1 10 5c4.8 0 7.5 5 7.5 5a12.6 12.6 0 0 1-2.4 3M5.3 6.8A12.7 12.7 0 0 0 2.5 10S5.2 15 10 15a7.7 7.7 0 0 0 3.1-.7" /><path d="M8.5 8.5a2.2 2.2 0 0 0 3 3" /><path d="M3.5 3.5l13 13" /></>,
  trash: <><path d="M4 5.8h12M8 5.8V4h4v1.8M5.6 5.8l.8 10.2h7.2l.8-10.2M8.4 9v4.4M11.6 9v4.4" /></>,
  check: <path d="M4.5 10.5 8.2 14 15.5 6" />,
  undo: <path d="M7.5 5 4 8.5 7.5 12M4 8.5h7a4 4 0 0 1 0 8H8" />,
  redo: <path d="M12.5 5 16 8.5 12.5 12M16 8.5H9a4 4 0 0 0 0 8h3" />,
} satisfies Record<string, ReactNode>

export type UtilIconName = keyof typeof UTIL_ICONS

interface IconProps { size?: number; className?: string }

function Svg({ children, size = 20, className }: IconProps & { children: ReactNode }) {
  return (
    <svg
      width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5"
      strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true" focusable="false"
    >
      {children}
    </svg>
  )
}

export function ToolIcon({ id, ...p }: IconProps & { id: ToolId | string }) {
  return <Svg {...p}>{TOOL_ICONS[id] ?? <circle cx="10" cy="10" r="5" />}</Svg>
}
export function UtilIcon({ name, ...p }: IconProps & { name: UtilIconName }) {
  return <Svg {...p}>{UTIL_ICONS[name]}</Svg>
}
export function Chevron({ size = 8 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.6"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{UTIL_ICONS.chevron}</svg>
  )
}
