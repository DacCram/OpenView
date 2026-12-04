from __future__ import annotations

import io
import time

import pytest
from PIL import Image, ImageDraw

from openview.providers import logos


@pytest.fixture(autouse=True)
def logo_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(logos, "logos_dir", lambda: tmp_path)
    logos._inflight.clear()
    return tmp_path


def png(img: Image.Image) -> bytes:
    b = io.BytesIO()
    img.save(b, "PNG")
    return b.getvalue()


def out_img(data: bytes) -> Image.Image:
    im = Image.open(io.BytesIO(data))
    assert im.format == "PNG" and im.mode == "RGB" and im.size == (192, 192)
    return im


def mark(colour, size=(400, 200), canvas=(500, 500)) -> Image.Image:
    im = Image.new("RGBA", canvas, (0, 0, 0, 0))
    ImageDraw.Draw(im).rectangle(((canvas[0] - size[0]) // 2, (canvas[1] - size[1]) // 2,
                                  (canvas[0] + size[0]) // 2 - 1, (canvas[1] + size[1]) // 2 - 1), fill=colour)
    return im


def test_opaque_square_is_full_bleed():
    im = Image.new("RGB", (300, 300), (20, 80, 200))
    ImageDraw.Draw(im).rectangle((60, 60, 239, 239), fill=(250, 250, 250))  # mark fills 60% -> left alone
    o = out_img(logos.normalise(png(im)))
    assert o.getpixel((2, 2)) == (20, 80, 200) and o.getpixel((96, 96))[0] > 240
    assert o.getpixel((189, 189)) == (20, 80, 200)


def test_non_square_opaque_photo_is_centre_cropped():
    im = Image.new("RGB", (600, 300))
    d = ImageDraw.Draw(im)
    for x in range(600):  # horizontal gradient: no flat border -> centre crop
        d.line((x, 0, x, 300), fill=(x // 3, 100, 255 - x // 3))
    o = out_img(logos.normalise(png(im)))
    assert o.getpixel((0, 96))[0] > 40  # left 150px cropped away: 150//3 = 50 (uncropped would be ~0)


def test_dark_transparent_mark_gets_light_backing_and_padding():
    o = out_img(logos.normalise(png(mark((10, 10, 10, 255)))))
    assert o.getpixel((2, 2)) == logos.LIGHT_BACKING
    assert o.getpixel((96, 96)) == (10, 10, 10)
    # wide mark: 68% of width -> columns 31..161 inked, outside is backing
    assert o.getpixel((20, 96)) == logos.LIGHT_BACKING and o.getpixel((172, 96)) == logos.LIGHT_BACKING
    assert o.getpixel((40, 96)) == (10, 10, 10)


def test_light_transparent_mark_gets_dark_backing():
    o = out_img(logos.normalise(png(mark((255, 255, 255, 255)))))
    assert o.getpixel((2, 2)) == logos.DARK_BACKING and o.getpixel((96, 96)) == (255, 255, 255)


def test_midtone_and_colourful_marks_get_light_backing():
    assert out_img(logos.normalise(png(mark((120, 120, 120, 255))))).getpixel((2, 2)) == logos.LIGHT_BACKING
    assert out_img(logos.normalise(png(mark((220, 40, 60, 255))))).getpixel((2, 2)) == logos.LIGHT_BACKING


def test_invisible_alpha_haze_does_not_make_a_box():
    im = mark((255, 255, 255, 255), size=(100, 100))
    haze = Image.new("RGBA", im.size, (255, 255, 255, 6))
    haze.alpha_composite(im)
    o = out_img(logos.normalise(png(haze)))
    assert o.getpixel((5, 5)) == logos.DARK_BACKING


def test_white_margin_logo_is_cropped_and_recentred():
    im = Image.new("RGB", (400, 400), (255, 255, 255))
    ImageDraw.Draw(im).ellipse((170, 170, 229, 229), fill=(200, 20, 20))  # small mark in a big white box
    o = out_img(logos.normalise(png(im)))
    assert o.getpixel((2, 2)) == (255, 255, 255)
    # content now occupies ~72% of the frame instead of 15%
    inked = [x for x in range(192) if o.getpixel((x, 96))[1] < 100]
    assert 120 <= len(inked) <= 150


def test_circle_icon_with_transparent_corners_is_full_bleed():
    im = Image.new("RGBA", (400, 400), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.ellipse((0, 0, 399, 399), fill=(240, 150, 20, 255))
    d.rectangle((150, 150, 250, 250), fill=(255, 255, 255, 255))
    o = out_img(logos.normalise(png(im)))
    assert o.getpixel((1, 1)) == (240, 150, 20)  # corners filled from the rim colour, not black


def test_multicolour_gapped_tile_falls_back_to_mark_layout():
    im = Image.new("RGBA", (400, 400), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    for i, c in enumerate([(240, 80, 30), (120, 190, 0), (0, 160, 240), (250, 190, 0)]):
        x, y = (i % 2) * 204, (i // 2) * 204
        d.rectangle((x, y, x + 195, y + 195), fill=(*c, 255))
    o = out_img(logos.normalise(png(im)))
    assert o.getpixel((2, 2)) == logos.LIGHT_BACKING  # not an olive rim-average


@pytest.mark.parametrize("data", [b"", b"<svg xmlns='http://www.w3.org/2000/svg'/>", b"not an image", png(Image.new("RGBA", (50, 50), (0, 0, 0, 0)))])
def test_undecodable_or_blank_returns_none(data):
    assert logos.normalise(data) is None


def test_nvstly_urls():
    assert logos.nvstly_urls("BTC-USD") == [f"{logos.ICONS}/crypto_icons/BTC.png"]
    assert logos.nvstly_urls("^GSPC") == [] and logos.nvstly_urls("GC=F") == []
    assert [u.rsplit("/", 1)[1] for u in logos.nvstly_urls("BRK-B")] == ["BRK-B.png", "BRK.B.png", "BRKB.png"]
    assert logos.nvstly_urls("AAPL") == [f"{logos.ICONS}/ticker_icons/AAPL.png"]


# ---- resolution order / caching (HTTP mocked) -------------------------------------------
SAMPLE = png(mark((10, 10, 10, 255)))


def patch_sources(monkeypatch, calls, finnhub=None, yahoo=None, nvstly=None):
    def mk(name, result):
        async def fn(symbol):
            calls.append(name)
            return result if result is not None else logos.Outcome()
        return fn

    monkeypatch.setattr(logos, "SOURCES", (("finnhub", mk("finnhub", finnhub)), ("yahoo", mk("yahoo", yahoo)), ("nvstly", mk("nvstly", nvstly))))


async def test_priority_finnhub_over_others(monkeypatch):
    calls: list[str] = []
    patch_sources(monkeypatch, calls, finnhub=logos.Outcome(SAMPLE), nvstly=logos.Outcome(SAMPLE))
    data, source = await logos.get_logo("AAPL")
    assert source == "finnhub" and out_img(data)
    assert logos.read_source(data) == "finnhub"


async def test_falls_through_to_nvstly_and_disk_cache(monkeypatch, logo_dir):
    calls: list[str] = []
    patch_sources(monkeypatch, calls, nvstly=logos.Outcome(SAMPLE))
    data, source = await logos.get_logo("MSFT")
    assert source == "nvstly" and (logo_dir / "MSFT.png").exists()
    calls.clear()
    data2, source2 = await logos.get_logo("MSFT")  # served from disk, no source touched
    assert calls == [] and source2 == "nvstly" and data2 == data


async def test_negative_cache_and_expiry(monkeypatch, logo_dir):
    calls: list[str] = []
    patch_sources(monkeypatch, calls)
    assert await logos.get_logo("ZZZZ") is None
    assert (logo_dir / "ZZZZ.miss").exists() and len(calls) == 3
    calls.clear()
    assert await logos.get_logo("ZZZZ") is None and calls == []  # negative hit
    (logo_dir / "ZZZZ.miss").write_text(str(int(time.time()) - 1))  # expired
    assert await logos.get_logo("ZZZZ") is None and len(calls) == 3
    ttl = int((logo_dir / "ZZZZ.miss").read_text()) - time.time()
    assert 23 * 3600 < ttl <= 24 * 3600


async def test_transient_failure_gets_short_negative_cache(monkeypatch, logo_dir):
    patch_sources(monkeypatch, [], nvstly=logos.Outcome(None, transient=True))
    assert await logos.get_logo("NETDOWN") is None
    ttl = int((logo_dir / "NETDOWN.miss").read_text()) - time.time()
    assert ttl <= logos.MISS_TTL_TRANSIENT


async def test_undecodable_download_falls_to_next_source(monkeypatch):
    calls: list[str] = []
    patch_sources(monkeypatch, calls, finnhub=logos.Outcome(b"<svg/>"), nvstly=logos.Outcome(SAMPLE))
    _, source = await logos.get_logo("SVGCO")
    assert source == "nvstly"


async def test_single_flight(monkeypatch):
    import asyncio
    calls: list[str] = []
    patch_sources(monkeypatch, calls, nvstly=logos.Outcome(SAMPLE))
    await asyncio.gather(*[logos.get_logo("KO") for _ in range(8)])
    assert calls.count("nvstly") == 1


async def test_download_rules(monkeypatch):
    import httpx

    def handler(request: httpx.Request) -> httpx.Response:
        p = request.url.path
        if p.endswith("ok.png"):
            return httpx.Response(200, content=SAMPLE, headers={"content-type": "image/png"})
        if p.endswith("svg.svg"):
            return httpx.Response(200, content=b"<svg/>", headers={"content-type": "image/svg+xml"})
        if p.endswith("html"):
            return httpx.Response(200, content=b"<html>", headers={"content-type": "text/html"})
        if p.endswith("big.png"):
            return httpx.Response(200, content=b"x" * (logos.MAX_BYTES + 10), headers={"content-type": "image/png"})
        if p.endswith("boom"):
            return httpx.Response(503)
        return httpx.Response(404)

    real = httpx.AsyncClient
    monkeypatch.setattr(logos.httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(handler), **{k: v for k, v in kw.items() if k != "transport"}))
    assert (await logos.download("https://x.test/ok.png")).data == SAMPLE
    assert (await logos.download("https://x.test/svg.svg")).data is None
    assert (await logos.download("https://x.test/html")).data is None
    assert (await logos.download("https://x.test/big.png")).data is None
    assert (await logos.download("https://x.test/boom")).transient is True
    nf = await logos.download("https://x.test/nope.png")
    assert nf.data is None and not nf.transient
    assert (await logos.download("http://x.test/ok.png")).data is None  # https only


# ---- route ---------------------------------------------------------------------------
@pytest.fixture
def logo_client(monkeypatch):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from openview.routers import logos as r

    app = FastAPI()
    app.include_router(r.router, prefix="/api")
    return TestClient(app)


def test_route_headers_404_and_validation(logo_client, monkeypatch):
    patch_sources(monkeypatch, [], nvstly=logos.Outcome(SAMPLE))
    r = logo_client.get("/api/logo/aapl")
    assert r.status_code == 200 and r.headers["content-type"] == "image/png"
    assert r.headers["cache-control"] == "public, max-age=604800" and r.headers["x-logo-source"] == "nvstly"
    out_img(r.content)
    patch_sources(monkeypatch, [])
    r = logo_client.get("/api/logo/NOPE")
    assert r.status_code == 404 and r.json()["error"] == "logo_not_found"
    assert logo_client.get("/api/logo/bad$sym").status_code == 400
    assert logo_client.get("/api/logo/..%2Fx").status_code in (400, 404)


@pytest.mark.live
async def test_live_logo_resolution():
    res = await logos.get_logo("AAPL")
    assert res is not None and out_img(res[0])
    assert await logos.get_logo("^GSPC") is None
