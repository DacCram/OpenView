import type { ReactNode } from 'react'

function Svg({ children, size = 18, fill = 'none' }: { children: ReactNode; size?: number; fill?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={fill} stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  )
}
type P = { size?: number }
export const IcCandles = (p: P) => <Svg {...p}><path d="M7 3v3M7 18v3M17 6v3M17 19v2" /><rect x="4.5" y="6" width="5" height="12" rx="1" fill="currentColor" fillOpacity=".85" /><rect x="14.5" y="9" width="5" height="10" rx="1" fill="currentColor" fillOpacity=".4" /></Svg>
export const IcHollow = (p: P) => <Svg {...p}><path d="M7 3v3M7 18v3M17 6v3M17 19v2" /><rect x="4.5" y="6" width="5" height="12" rx="1" /><rect x="14.5" y="9" width="5" height="10" rx="1" /></Svg>
export const IcHeikin = (p: P) => <Svg {...p}><path d="M5 5v2M5 17v2M12 4v3M12 17v3M19 8v2" /><rect x="3" y="7" width="4" height="10" rx="1" fill="currentColor" fillOpacity=".85" /><rect x="10" y="7" width="4" height="10" rx="1" fill="currentColor" fillOpacity=".55" /><rect x="17" y="10" width="4" height="8" rx="1" fill="currentColor" fillOpacity=".3" /></Svg>
export const IcArea = (p: P) => <Svg {...p}><path d="M3 17l5-6 4 3 5-8 4 5v8H3z" fill="currentColor" fillOpacity=".22" /><path d="M3 17l5-6 4 3 5-8 4 5" /></Svg>
export const IcLine = (p: P) => <Svg {...p}><path d="M3 17l5-6 4 3 5-8 4 5" /></Svg>
export const IcBars = (p: P) => <Svg {...p}><path d="M7 4v16M4 8h3M17 6v14M17 15h3" /><path d="M12 9v9M12 11h-1M12 15h1" /></Svg>
export const IcIndicators = (p: P) => <Svg {...p}><path d="M3 15c2.5-8 4.5-8 6.5-2s4 6 6.5-1 3.5-5 5-3" /><path d="M3 20h18" opacity=".45" /></Svg>
export const IcCompare = (p: P) => <Svg {...p}><path d="M3 17l5-4 4 3 6-8" /><path d="M19 3v6M16 6h6" /></Svg>
export const IcLayout1 = (p: P) => <Svg {...p}><rect x="3.5" y="4.5" width="17" height="15" rx="2" /></Svg>
export const IcLayout2 = (p: P) => <Svg {...p}><rect x="3.5" y="4.5" width="17" height="15" rx="2" /><path d="M12 4.5v15" /></Svg>
export const IcBell = (p: P) => <Svg {...p}><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15L6 16z" /><path d="M10 21h4" /></Svg>
export const IcUndo = (p: P) => <Svg {...p}><path d="M9 14L4 9l5-5" /><path d="M4 9h10a6 6 0 0 1 0 12h-3" /></Svg>
export const IcRedo = (p: P) => <Svg {...p}><path d="M15 14l5-5-5-5" /><path d="M20 9H10a6 6 0 0 0 0 12h3" /></Svg>
export const IcCamera = (p: P) => <Svg {...p}><path d="M4 8h3l2-3h6l2 3h3v11H4V8z" /><circle cx="12" cy="13" r="3.5" /></Svg>
export const IcGear = (p: P) => <Svg {...p}><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1" /></Svg>
export const IcChevron = (p: P) => <Svg size={p.size ?? 12}><path d="M6 9l6 6 6-6" /></Svg>
export const IcX = (p: P) => <Svg size={p.size ?? 14}><path d="M6 6l12 12M18 6L6 18" /></Svg>
export const IcSearch = (p: P) => <Svg size={p.size ?? 15}><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></Svg>
export const IcEye = (p: P) => <Svg size={p.size ?? 15}><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></Svg>
export const IcEyeOff = (p: P) => <Svg size={p.size ?? 15}><path d="M3 3l18 18" /><path d="M10.5 6.2A9.5 9.5 0 0 1 12 5c6 0 10 7 10 7a17 17 0 0 1-3.2 4M6.3 7.3C3.5 9 2 12 2 12s4 7 10 7c1.5 0 2.8-.4 4-1" /></Svg>
export const IcPlus = (p: P) => <Svg size={p.size ?? 15}><path d="M12 5v14M5 12h14" /></Svg>
export const IcCheck = (p: P) => <Svg size={p.size ?? 14}><path d="M5 12.5l4.5 4.5L19 7" /></Svg>
export const IcPencil = (p: P) => <Svg {...p}><path d="M4 20l1-4L16.5 4.5a2 2 0 0 1 3 3L8 19l-4 1z" /></Svg>
export const IcClock = (p: P) => <Svg size={p.size ?? 13}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></Svg>
export const IcFullscreen = (p: P) => <Svg {...p}><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></Svg>
export const IcExitFullscreen = (p: P) => <Svg {...p}><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" /></Svg>
export const IcTarget = (p: P) => <Svg {...p}><path d="M3 17l6-5 4 3 4-6" /><path d="M17 9l4-3M17 9l4 1M17 9l4 6" opacity=".8" /></Svg>
export const IcTree = (p: P) => <Svg {...p}><path d="M4 5h6M4 12h10M4 19h14" /><path d="M14 5h6M18 12h2" opacity=".5" /></Svg>
export const IcPanel = (p: P) => <Svg {...p}><rect x="3.5" y="4.5" width="17" height="15" rx="2" /><path d="M3.5 14h17" /></Svg>

export const CHART_TYPE_ICON = { candles: IcCandles, hollow: IcHollow, heikin: IcHeikin, area: IcArea, line: IcLine, bar: IcBars } as const
