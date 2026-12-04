"""Company / crypto logos, normalised to a 192x192 opaque PNG.

Resolution order (first hit wins):
  1. Finnhub ``/stock/profile2`` logo URL (only when a key is set and the symbol is a plain US ticker; key sent as header)
  2. Yahoo (yfinance ``info['logo_url']`` when present)
  3. ``nvstly/icons`` on GitHub: ``ticker_icons/{SYMBOL}.png`` (BRK-B and BRK.B variants) or ``crypto_icons/{BASE}.png`` for X-USD
Sources run concurrently but are consumed in priority order. Results are cached on disk
(``<dirname(OPENVIEW_DB_PATH)>/logos/<SYMBOL>.png``) with a negative marker (``<SYMBOL>.miss``, 24h) for misses.

Normalisation (Pillow) turns whatever was downloaded into a balanced square so the UI can crop it to a circle:
  * mostly opaque art      -> centre-crop (full-bleed); transparent corners are filled from the rim colour
  * flat border colour     -> the flat margin is cropped away and the mark re-centred with modest padding
  * meaningful transparency-> trimmed to the alpha bbox, fitted in the inner 68%, on a solid backing picked by luminance
"""
from __future__ import annotations

import asyncio
import io
import logging
import re
import tempfile
import time
from dataclasses import dataclass
from pathlib import Path

import httpx
from PIL import Image, ImageChops, ImageFilter, ImageStat, PngImagePlugin

from ..config import redact, settings
from . import finnhub

log = logging.getLogger("openview.logos")

SIZE = 192
INNER_FRAC = 0.68  # transparent marks fit in this fraction of the square
FLAT_TARGET_FRAC = 0.72  # content of a flat-margin logo is re-laid to this fraction
FLAT_TRIGGER_FRAC = 0.64  # ...only when it currently occupies less than this
LIGHT_BACKING = (0xF4, 0xF5, 0xF7)
DARK_BACKING = (0x16, 0x1A, 0x22)
LIGHT_MARK_LUMA = 185  # mean luminance (0-255) at/above which a transparent mark is "light" -> dark backing
OPAQUE_FRACTION = 0.70  # share of pixels with alpha >= 250 above which an image is treated as full-bleed art
MAX_BYTES = 2 * 1024 * 1024
MAX_PIXELS = 4096 * 4096
MISS_TTL = 24 * 3600
MISS_TTL_TRANSIENT = 10 * 60  # a source erred (network/5xx) instead of saying "not found"
YAHOO_TIMEOUT = 3.0
SYMBOL_RE = re.compile(r"^[A-Z0-9^][A-Z0-9^.\-=]{0,19}$")
ICONS = "https://raw.githubusercontent.com/nvstly/icons/main"
SOURCE_KEY = "ov-source"

_tmp_dir: Path | None = None


def valid_symbol(symbol: str) -> bool:
    return bool(SYMBOL_RE.match(symbol))


def logos_dir() -> Path:
    """`<dirname(db_path)>/logos`; for an in-memory DB (tests) a process-local temp dir."""
    global _tmp_dir
    p = settings.db_path
    if p == ":memory:" or not p:
        if _tmp_dir is None:
            _tmp_dir = Path(tempfile.mkdtemp(prefix="ov-logos-"))
        return _tmp_dir
    d = Path(p).expanduser().resolve().parent / "logos"
    d.mkdir(parents=True, exist_ok=True)
    return d


# ---------------------------------------------------------------- normalisation
def _luma(rgb: tuple[int, int, int]) -> float:
    return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]


def _open(data: bytes) -> Image.Image | None:
    try:
        img = Image.open(io.BytesIO(data))
        if img.width * img.height > MAX_PIXELS or img.width < 8 or img.height < 8:
            return None
        if getattr(img, "n_frames", 1) > 1:
            img.seek(0)
        img.load()
        return img.convert("RGBA")
    except Exception:  # noqa: BLE001 - truncated/unsupported/SVG/decompression bomb -> "not an image"
        return None


def _shrink(img: Image.Image, limit: int = 768) -> Image.Image:
    if max(img.size) > limit:
        img = img.copy()
        img.thumbnail((limit, limit), Image.Resampling.LANCZOS)
    return img


def _rim_colour(img: Image.Image) -> tuple[tuple[int, int, int], bool]:
    """(mean colour of the opaque pixels hugging the image frame, whether those pixels agree with each other).

    Used to fill transparent corners of full-bleed art (rounded squares / circles). A multi-coloured rim (e.g. the
    Microsoft grid, whose transparent gaps reach the frame) is reported as incoherent so the caller falls back to
    the transparent-mark treatment instead of inventing a muddy mean colour.
    """
    w, h = img.size
    band = max(2, round(min(w, h) * 0.08))
    px = img.load()
    step = max(1, min(w, h) // 96)
    samples = [px[x, y][:3] for y in range(0, h, step) for x in range(0, w, step)
               if (min(x, w - 1 - x) < band or min(y, h - 1 - y) < band) and px[x, y][3] >= 240]
    if not samples:  # transparent frame (e.g. a circle): sample just inside the opaque bbox
        bb = img.getchannel("A").point(lambda v: 255 if v >= 240 else 0).getbbox()
        if not bb:
            return LIGHT_BACKING, False
        x0, y0, x1, y1 = bb
        inset = max(1, (y1 - y0) // 8)
        samples = [px[x, y][:3] for x in range(x0, x1, max(1, (x1 - x0) // 48)) for y in (y0 + inset, y1 - 1 - inset) if px[x, y][3] >= 240]
        if not samples:
            return LIGHT_BACKING, False
    n = len(samples)
    mean = tuple(sum(p[i] for p in samples) // n for i in range(3))
    mad = max(sum(abs(p[i] - mean[i]) for p in samples) / n for i in range(3))
    return mean, mad <= 28  # type: ignore[return-value]


def _flat_border(rgb: Image.Image) -> tuple[int, int, int] | None:
    """Colour of a near-uniform 2px outer frame (>=92% of frame pixels within tolerance of the median), else None."""
    w, h = rgb.size
    px = rgb.load()
    frame = [px[x, y] for x in range(w) for y in (0, 1, h - 2, h - 1)] + [px[x, y] for y in range(h) for x in (0, 1, w - 2, w - 1)]
    chans = [sorted(p[i] for p in frame) for i in range(3)]
    med = tuple(c[len(c) // 2] for c in chans)
    tol = 14
    ok = sum(1 for p in frame if max(abs(p[i] - med[i]) for i in range(3)) <= tol)
    return med if ok / len(frame) >= 0.92 else None  # type: ignore[return-value]


def _diff(rgb: Image.Image, bg: tuple[int, int, int]) -> Image.Image:
    r, g, b = ImageChops.difference(rgb, Image.new("RGB", rgb.size, bg)).split()
    return ImageChops.lighter(ImageChops.lighter(r, g), b)


FLAT_TOL = 18


def _content_bbox(diff: Image.Image) -> tuple[int, int, int, int] | None:
    mask = diff.point(lambda v: 255 if v > FLAT_TOL else 0).filter(ImageFilter.MinFilter(3))  # erode: ignore specks
    return mask.getbbox()


def _contain(content: Image.Image, backing: tuple[int, int, int], frac: float) -> Image.Image:
    """Fit `content` (RGBA) inside the central `frac` of a SIZE square filled with `backing`."""
    canvas = Image.new("RGB", (SIZE, SIZE), backing)
    box = SIZE * frac
    scale = min(box / content.width, box / content.height)
    nw, nh = max(1, round(content.width * scale)), max(1, round(content.height * scale))
    m = content.resize((nw, nh), Image.Resampling.LANCZOS)
    canvas.paste(m, ((SIZE - nw) // 2, (SIZE - nh) // 2), m)
    return canvas


def normalise(data: bytes) -> bytes | None:
    """Raw image bytes -> 192x192 opaque RGB PNG bytes (None if undecodable / blank)."""
    img = _open(data)
    if img is None:
        return None
    img = _shrink(img)
    alpha = img.getchannel("A")
    total = img.width * img.height
    hist = alpha.histogram()
    opaque_frac = sum(hist[250:]) / total
    visible_frac = sum(hist[17:]) / total
    if visible_frac < 0.005:
        return None  # fully transparent / blank

    out = None
    if opaque_frac >= OPAQUE_FRACTION:
        out = _normalise_opaque(img, has_alpha=opaque_frac < 0.995)
    if out is None:
        out = _normalise_transparent(img, alpha)
    if out is None:
        return None
    return _encode(out)


def _normalise_transparent(img: Image.Image, alpha: Image.Image) -> Image.Image | None:
    bbox = alpha.point(lambda v: 255 if v > 16 else 0).getbbox()
    if not bbox:
        return None
    mark = img.crop(bbox)
    clean = mark.getchannel("A").point(lambda v: 0 if v < 24 else v)  # drop invisible haze that would show as a faint box
    mark.putalpha(clean)
    solid = mark.getchannel("A").point(lambda v: 255 if v > 128 else 0)
    if not solid.getbbox():
        return None
    mean = ImageStat.Stat(mark.convert("RGB"), mask=solid).mean
    backing = DARK_BACKING if _luma(mean) >= LIGHT_MARK_LUMA else LIGHT_BACKING  # type: ignore[arg-type]
    return _contain(mark, backing, INNER_FRAC)


def _normalise_opaque(img: Image.Image, has_alpha: bool) -> Image.Image | None:
    rim, coherent = _rim_colour(img)
    if has_alpha and not coherent:
        return None  # patchwork of art and gaps, not a solid tile
    flat = Image.new("RGBA", img.size, (*rim, 255))
    flat.alpha_composite(img)
    rgb = flat.convert("RGB")
    w, h = rgb.size
    border = _flat_border(rgb)
    if border is not None:
        diff = _diff(rgb, border)
        bb = _content_bbox(diff)
        if bb is not None:
            cw, ch = bb[2] - bb[0], bb[3] - bb[1]
            if max(cw / w, ch / h) < FLAT_TRIGGER_FRAC or max(w, h) / min(w, h) > 1.25:
                # keep only what really differs from the flat margin (a vignette/gradient inside the crop would
                # otherwise show up as a faint box on the re-laid canvas)
                m = rgb.crop(bb).convert("RGBA")
                m.putalpha(diff.crop(bb).point(lambda v: min(255, max(0, (v - FLAT_TOL) * 255 // 24))))
                return _contain(m, border, FLAT_TARGET_FRAC)
    side = min(w, h)
    left, top = (w - side) // 2, (h - side) // 2
    sq = rgb.crop((left, top, left + side, top + side))
    return sq.resize((SIZE, SIZE), Image.Resampling.LANCZOS)


def _encode(img: Image.Image, source: str | None = None) -> bytes:
    buf = io.BytesIO()
    info = PngImagePlugin.PngInfo()
    if source:
        info.add_text(SOURCE_KEY, source)
    img.convert("RGB").save(buf, "PNG", optimize=True, pnginfo=info)
    return buf.getvalue()


def tag_source(png: bytes, source: str) -> bytes:
    """Embed the resolving source in the PNG (tEXt) so a disk hit can still report `X-Logo-Source`."""
    with Image.open(io.BytesIO(png)) as im:
        im.load()
        return _encode(im, source)


def read_source(png: bytes) -> str:
    try:
        with Image.open(io.BytesIO(png)) as im:
            return str(im.text.get(SOURCE_KEY, "cache"))  # type: ignore[attr-defined]
    except Exception:  # noqa: BLE001
        return "cache"


# ---------------------------------------------------------------- download
class Fetcher:
    """Tiny httpx wrapper with a per-event-loop semaphore of 4 concurrent downloads."""

    def __init__(self) -> None:
        self._sem: asyncio.Semaphore | None = None
        self._loop: asyncio.AbstractEventLoop | None = None

    def sem(self) -> asyncio.Semaphore:
        loop = asyncio.get_running_loop()
        if self._sem is None or self._loop is not loop:
            self._sem, self._loop = asyncio.Semaphore(4), loop
        return self._sem


_fetcher = Fetcher()


@dataclass
class Outcome:
    data: bytes | None = None
    transient: bool = False  # source failed (not "definitely absent")


async def download(url: str) -> Outcome:
    """GET `url` -> image bytes (<=2MB, image/* only). 404/non-image -> Outcome(None); network/5xx -> transient."""
    if not url.lower().startswith("https://"):
        return Outcome()
    async with _fetcher.sem():
        try:
            async with httpx.AsyncClient(timeout=httpx.Timeout(8.0, connect=4.0), follow_redirects=True, max_redirects=3) as c:
                async with c.stream("GET", url, headers={"Accept": "image/png,image/*;q=0.8"}) as r:
                    if r.status_code == 404:
                        return Outcome()
                    if r.status_code != 200:
                        return Outcome(transient=r.status_code >= 500 or r.status_code == 429)
                    ctype = r.headers.get("content-type", "").split(";")[0].strip().lower()
                    if not ctype.startswith("image/") or "svg" in ctype:
                        return Outcome()
                    if int(r.headers.get("content-length") or 0) > MAX_BYTES:
                        return Outcome()
                    buf = bytearray()
                    async for chunk in r.aiter_bytes():
                        buf += chunk
                        if len(buf) > MAX_BYTES:
                            return Outcome()
                    return Outcome(bytes(buf))
        except (httpx.HTTPError, ValueError) as e:
            log.info("logo download failed: %s", redact(f"{type(e).__name__}"))
            return Outcome(transient=True)


# ---------------------------------------------------------------- sources
def nvstly_urls(symbol: str) -> list[str]:
    s = symbol.upper()
    if s.startswith("^") or "=" in s:
        return []  # indices, futures, FX: no logos
    m = re.match(r"^([A-Z0-9]{2,10})-USD[T]?$", s)
    if m:
        return [f"{ICONS}/crypto_icons/{m.group(1)}.png"]
    variants = [s]
    if "-" in s:
        variants += [s.replace("-", "."), s.replace("-", "")]  # BRK-B, BRK.B, BRKB
    elif "." in s and re.match(r"^[A-Z]{1,5}\.[A-Z]$", s):
        variants.append(s.replace(".", "-"))
    return [f"{ICONS}/ticker_icons/{v}.png" for v in dict.fromkeys(variants)]


async def _src_finnhub(symbol: str) -> Outcome:
    if not settings.finnhub_api_key or not finnhub.is_us_equity(symbol):
        return Outcome()
    try:
        prof = await finnhub.fetch_profile(symbol)
    except Exception as e:  # noqa: BLE001
        log.info("finnhub logo lookup %s failed: %s", symbol, redact(f"{type(e).__name__}: {e}"))
        return Outcome(transient=True)
    url = (prof or {}).get("logo")
    if not url:
        return Outcome()
    return await download(url)


def _yahoo_logo_url(symbol: str) -> str | None:
    import yfinance as yf

    info = yf.Ticker(symbol).get_info()
    url = info.get("logo_url") if isinstance(info, dict) else None
    return url if isinstance(url, str) and url.startswith("https://") else None


async def _src_yahoo(symbol: str) -> Outcome:
    if symbol.startswith("^") or "=" in symbol:
        return Outcome()
    try:
        from . import yahoo

        url = await asyncio.wait_for(yahoo.call(_yahoo_logo_url, symbol, retries=1), YAHOO_TIMEOUT)
    except Exception:  # noqa: BLE001 - slow/failed lookup is not an error for the user
        return Outcome()
    return await download(url) if url else Outcome()


async def _src_nvstly(symbol: str) -> Outcome:
    transient = False
    for url in nvstly_urls(symbol):
        out = await download(url)
        if out.data:
            return out
        transient = transient or out.transient
    return Outcome(transient=transient)


SOURCES = (("finnhub", _src_finnhub), ("yahoo", _src_yahoo), ("nvstly", _src_nvstly))


async def resolve(symbol: str) -> tuple[bytes, str, bool]:
    """-> (normalised PNG, source name, transient_failure). Empty bytes if nothing resolved."""
    tasks = [(name, asyncio.ensure_future(fn(symbol))) for name, fn in SOURCES]
    transient = False
    try:
        for name, task in tasks:
            try:
                out = await task
            except asyncio.CancelledError:
                raise
            except Exception as e:  # noqa: BLE001
                log.info("logo source %s failed: %s", name, redact(f"{type(e).__name__}: {e}"))
                transient = True
                continue
            transient = transient or out.transient
            if not out.data:
                continue
            png = await asyncio.to_thread(normalise, out.data)
            if png:
                return tag_source(png, name), name, False
    finally:
        for _, t in tasks:
            if not t.done():
                t.cancel()
    return b"", "", transient


# ---------------------------------------------------------------- cache + single flight
_inflight: dict[str, asyncio.Task] = {}


def _paths(symbol: str) -> tuple[Path, Path]:
    d = logos_dir()
    return d / f"{symbol}.png", d / f"{symbol}.miss"


def _read_cached(symbol: str) -> tuple[bytes | None, bool]:
    """-> (png or None, known_miss)"""
    png_p, miss_p = _paths(symbol)
    try:
        return png_p.read_bytes(), False
    except OSError:
        pass
    try:
        if int(miss_p.read_text().strip() or 0) > time.time():
            return None, True
    except (OSError, ValueError):
        pass
    return None, False


def _write(symbol: str, png: bytes | None, transient: bool = False) -> None:
    png_p, miss_p = _paths(symbol)
    try:
        if png:
            tmp = png_p.with_suffix(".tmp")
            tmp.write_bytes(png)
            tmp.replace(png_p)
            miss_p.unlink(missing_ok=True)
        else:
            miss_p.write_text(str(int(time.time() + (MISS_TTL_TRANSIENT if transient else MISS_TTL))))
    except OSError as e:
        log.warning("logo cache write failed: %s", e)


async def get_logo(symbol: str) -> tuple[bytes, str] | None:
    """Normalised logo PNG + source for an upper-case valid symbol, or None (404)."""
    cached, miss = await asyncio.to_thread(_read_cached, symbol)
    if cached:
        return cached, read_source(cached)
    if miss:
        return None
    task = _inflight.get(symbol)
    if task is None or task.done():
        async def run() -> tuple[bytes, str] | None:
            try:
                png, source, transient = await resolve(symbol)
                await asyncio.to_thread(_write, symbol, png or None, transient)
                return (png, source) if png else None
            finally:
                _inflight.pop(symbol, None)

        task = asyncio.ensure_future(run())
        _inflight[symbol] = task
    return await asyncio.shield(task)
