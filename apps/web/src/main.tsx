import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Navigate, Route, Routes, useParams } from 'react-router-dom'
import './index.css'
import { AppProvider, LAST_SYMBOL_KEY } from './lib/AppContext'
import { Layout } from './components/Layout'
import { Home } from './pages/Dashboard'
import { Chart } from './pages/Chart'
import { Macro } from './pages/Macro'
import { Screener } from './pages/Screener'
import { Alerts } from './pages/Alerts'
import { Portfolio } from './pages/Portfolio'
import './lib/density'
import { ThemeProvider, bootTheme } from './lib/theme'

bootTheme()

const lastSymbol = (): string => { try { return localStorage.getItem(LAST_SYMBOL_KEY) || 'AAPL' } catch { return 'AAPL' } }

function ChartIndex() { return <Navigate to={`/c/${encodeURIComponent(lastSymbol())}`} replace /> }
function StockRedirect() { const { symbol } = useParams(); return <Navigate to={`/c/${encodeURIComponent(symbol ?? lastSymbol())}?panel=research`} replace /> }
function LegacyChart() { const { symbol } = useParams(); return <Navigate to={`/c/${encodeURIComponent(symbol ?? lastSymbol())}`} replace /> }

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
    <BrowserRouter>
      <AppProvider>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<Home />} />
            <Route path="c" element={<ChartIndex />} />
            <Route path="c/:symbol" element={<Chart />} />
            <Route path="s" element={<Screener />} />
            <Route path="m" element={<Macro />} />
            <Route path="a" element={<Alerts />} />
            <Route path="p" element={<Portfolio />} />
            <Route path="stock/:symbol" element={<StockRedirect />} />
            <Route path="charts" element={<ChartIndex />} />
            <Route path="charts/:symbol" element={<LegacyChart />} />
            <Route path="screener" element={<Navigate to="/s" replace />} />
            <Route path="alerts" element={<Navigate to="/a" replace />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </AppProvider>
    </BrowserRouter>
    </ThemeProvider>
  </StrictMode>,
)
