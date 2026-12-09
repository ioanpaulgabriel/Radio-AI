"""Source gathering utilities for AI Talk Radio Studio (Websites, Facebook, RSS, Weather)."""

from __future__ import annotations

import asyncio
from datetime import datetime
import logging
import re
from typing import Any
from urllib.parse import quote_plus, urlparse
import xml.etree.ElementTree as ET

import aiohttp
from bs4 import BeautifulSoup

LOGGER = logging.getLogger(__name__)

DEFAULT_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
    ),
    "Accept-Language": "ro-RO,ro;q=0.9,en-US;q=0.8,en;q=0.7",
}

WMO_CODES_RO = {
    0: "cer senin",
    1: "predominant senin",
    2: "parțial noros",
    3: "cer acoperit",
    45: "ceață",
    48: "ceață cu chiciură",
    51: "burniță slabă",
    53: "burniță moderată",
    61: "ploaie slabă",
    63: "ploaie moderată",
    65: "ploaie torențială",
    71: "ninsoare slabă",
    73: "ninsoare moderată",
    75: "ninsoare abundentă",
    80: "averse slabe",
    81: "averse moderate",
    95: "furtună cu descărcări electrice",
}


def _clean_text(text: str, max_len: int = 4000) -> str:
    cleaned = re.sub(r"\s+", " ", text or "").strip()
    return cleaned[:max_len]


def _normalize_facebook_url(url: str) -> list[str]:
    """Return candidate URLs ordered from easiest-to-parse mobile/basic to canonical."""
    parsed = urlparse(url.strip())
    if not parsed.scheme:
        parsed = urlparse(f"https://{url.strip()}")
    path = parsed.path or "/"
    query = f"?{parsed.query}" if parsed.query else ""
    return [
        f"https://mbasic.facebook.com{path}{query}",
        f"https://m.facebook.com{path}{query}",
        f"https://www.facebook.com{path}{query}",
    ]


async def _http_get_text(session: aiohttp.ClientSession, url: str, headers: dict[str, str], timeout_sec: int = 12) -> tuple[int, str]:
    """Fetch text over HTTP(S), retrying with ssl=False if a site has broken TLS chains."""
    try:
        async with session.get(
            url,
            headers=headers,
            timeout=aiohttp.ClientTimeout(total=timeout_sec),
            allow_redirects=True,
        ) as resp:
            return resp.status, await resp.text(errors="ignore")
    except aiohttp.ClientSSLError:
        async with session.get(
            url,
            headers=headers,
            timeout=aiohttp.ClientTimeout(total=timeout_sec),
            allow_redirects=True,
            ssl=False,
        ) as resp:
            return resp.status, await resp.text(errors="ignore")


async def fetch_website_content(session: aiohttp.ClientSession, url: str) -> str:
    """Fetch and extract readable article/announcement text from a website URL (plus RSS autodiscovery)."""
    target = url.strip()
    if not target.startswith(("http://", "https://")):
        target = f"https://{target}"
    domain = urlparse(target).netloc or target
    try:
        status, html = await _http_get_text(
            session,
            target,
            {**DEFAULT_HEADERS, "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"},
            timeout_sec=14,
        )
        if status >= 400:
            return (
                f"### Website Source ({domain}): {target}\n"
                f"- Direct HTTP fetch returned status {status}. "
                f"IMPORTANT: Use Google Search grounding (`site:{domain}`) to retrieve today's latest news and posts from {target}."
            )

        soup = BeautifulSoup(html, "html.parser")
        rss_href = ""
        rss_link = soup.find("link", attrs={"type": re.compile(r"application/(rss|atom)\+xml", re.I)})
        if rss_link and rss_link.get("href"):
            href = str(rss_link["href"]).strip()
            if href.startswith("http"):
                rss_href = href
            elif href.startswith("/"):
                parsed_t = urlparse(target)
                rss_href = f"{parsed_t.scheme}://{parsed_t.netloc}{href}"

        title = soup.title.string.strip() if soup.title and soup.title.string else target
        meta_blocks: list[str] = []
        for meta_key in ("og:title", "og:description", "description"):
            m = soup.find("meta", attrs={"property": meta_key}) or soup.find("meta", attrs={"name": meta_key})
            if m and m.get("content"):
                mtxt = _clean_text(str(m["content"]), 500)
                if mtxt and mtxt not in meta_blocks:
                    meta_blocks.append(mtxt)

        for tag in soup(["script", "style", "noscript", "svg", "footer", "nav"]):
            tag.decompose()

        blocks: list[str] = list(meta_blocks)
        for el in soup.find_all(["h1", "h2", "h3", "h4", "p", "li", "article"]):
            txt = _clean_text(el.get_text(" ", strip=True), 600)
            if len(txt) >= 18 and txt not in blocks:
                blocks.append(txt)
            if len(blocks) >= 28:
                break

        rss_section = ""
        if rss_href and len(blocks) < 10:
            rss_section = await fetch_rss_feed(session, rss_href)

        body = "\n- ".join(blocks) if blocks else _clean_text(soup.get_text(" ", strip=True), 2500)
        if len(body) < 120 and not rss_section:
            return (
                f"### Website Source ({domain}): {target}\n"
                f"- Page returned minimal static HTML (likely JavaScript-rendered). "
                f"IMPORTANT: Use Google Search grounding (`site:{domain}`) to retrieve the latest articles/news from {target}."
            )
        combined = f"### Website: {title} ({target})\n- {body}"
        if rss_section and not rss_section.startswith("[RSS"):
            combined += f"\n\n{rss_section}"
        return combined
    except Exception as err:
        LOGGER.debug("Website fetch failed for %s: %s", target, err)
        return (
            f"### Website Source ({domain}): {target}\n"
            f"- Direct fetch failed ({err}). "
            f"IMPORTANT: Use Google Search grounding (`site:{domain}`) to find latest updates from {target}."
        )


async def fetch_rss_feed(session: aiohttp.ClientSession, url: str) -> str:
    """Fetch and parse an RSS or Atom feed."""
    target = url.strip()
    if not target.startswith(("http://", "https://")):
        target = f"https://{target}"
    try:
        status, xml_text = await _http_get_text(session, target, DEFAULT_HEADERS, timeout_sec=12)
        if status >= 400:
            return f"[RSS {target}: HTTP {status}]"
        root = ET.fromstring(xml_text)
        items: list[str] = []
        for item in root.findall(".//item")[:8]:
            title = (item.findtext("title") or "").strip()
            desc = BeautifulSoup(item.findtext("description") or "", "html.parser").get_text(" ", strip=True)
            pub = (item.findtext("pubDate") or "").strip()
            if title:
                items.append(f"- [{pub}] {title}: {_clean_text(desc, 300)}")
        if not items:
            # Atom fallback
            ns = {"atom": "http://www.w3.org/2005/Atom"}
            for entry in root.findall(".//atom:entry", ns)[:8]:
                title = (entry.findtext("atom:title", default="", namespaces=ns) or "").strip()
                summary = (entry.findtext("atom:summary", default="", namespaces=ns) or "").strip()
                if title:
                    items.append(f"- {title}: {_clean_text(summary, 300)}")
        if items:
            return f"### RSS Feed ({target})\n" + "\n".join(items)
        return f"[RSS {target}: no items parsed]"
    except Exception as err:
        LOGGER.debug("RSS fetch failed for %s: %s", target, err)
        return f"[RSS {target}: error ({err})]"


async def fetch_facebook_source(session: aiohttp.ClientSession, fb_url_or_handle: str) -> str:
    """Attempt public Facebook page/group extraction via mbasic/OG tags, with search hint fallback."""
    raw = fb_url_or_handle.strip()
    if not raw:
        return ""
    if "facebook.com" not in raw.lower() and not raw.startswith(("http://", "https://")):
        raw = f"https://www.facebook.com/{raw.lstrip('@/')}"

    extracted_snippets: list[str] = []
    page_title = raw

    for candidate in _normalize_facebook_url(raw):
        try:
            status, html = await _http_get_text(
                session,
                candidate,
                {**DEFAULT_HEADERS, "Accept": "text/html,application/xhtml+xml"},
                timeout_sec=10,
            )
            if status >= 400:
                continue
            soup = BeautifulSoup(html, "html.parser")
            if soup.title and soup.title.string:
                page_title = soup.title.string.strip()
            for meta_prop in ("og:title", "og:description", "description"):
                meta = soup.find("meta", attrs={"property": meta_prop}) or soup.find(
                    "meta", attrs={"name": meta_prop}
                )
                if meta and meta.get("content"):
                    txt = _clean_text(str(meta["content"]), 600)
                    if txt and txt not in extracted_snippets:
                        extracted_snippets.append(txt)
            for tag in soup.find_all(["p", "div", "span"]):
                classes = " ".join(tag.get("class") or [])
                if "story_body_container" in classes or tag.name == "p":
                    txt = _clean_text(tag.get_text(" ", strip=True), 500)
                    if (
                        len(txt) >= 35
                        and "log in" not in txt.lower()
                        and "conecteaz" not in txt.lower()
                        and txt not in extracted_snippets
                    ):
                        extracted_snippets.append(txt)
                if len(extracted_snippets) >= 12:
                    break
            if extracted_snippets:
                break
        except Exception:
            continue

    if extracted_snippets:
        joined = "\n- ".join(extracted_snippets[:10])
        return f"### Facebook Source: {page_title} ({raw})\n- {joined}"

    slug = urlparse(raw).path.strip("/") or raw
    return (
        f"### Facebook Source (Search Grounding Hint): {raw}\n"
        f"- Public scraping blocked by login wall; use Google Search grounding for recent public posts, "
        f"announcements, and events related to Facebook page/group '{slug}'."
    )


async def fetch_live_weather(session: aiohttp.ClientSession, city: str) -> str:
    """Fetch current weather & local time for the station city via Open-Meteo (free, no key)."""
    city_clean = (city or "").strip()
    if not city_clean:
        return ""
    try:
        geo_url = f"https://geocoding-api.open-meteo.com/v1/search?name={quote_plus(city_clean)}&count=1&language=ro"
        async with session.get(geo_url, timeout=aiohttp.ClientTimeout(total=8)) as resp:
            if resp.status >= 400:
                return ""
            geo_data = await resp.json()
        results = geo_data.get("results") or []
        if not results:
            # Try splitting "Miroslava, Iasi" -> "Miroslava"
            first_part = city_clean.split(",")[0].strip()
            if first_part and first_part != city_clean:
                geo_url = f"https://geocoding-api.open-meteo.com/v1/search?name={quote_plus(first_part)}&count=1&language=ro"
                async with session.get(geo_url, timeout=aiohttp.ClientTimeout(total=8)) as resp2:
                    if resp2.status < 400:
                        geo_data = await resp2.json()
                        results = geo_data.get("results") or []
        if not results:
            return ""
        loc = results[0]
        lat = loc["latitude"]
        lon = loc["longitude"]
        resolved_name = loc.get("name", city_clean)

        wx_url = (
            f"https://api.open-meteo.com/v1/forecast?latitude={lat}&longitude={lon}"
            f"&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m"
            f"&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=1"
        )
        async with session.get(wx_url, timeout=aiohttp.ClientTimeout(total=8)) as resp:
            if resp.status >= 400:
                return ""
            wx = await resp.json()
        cur = wx.get("current") or {}
        daily = wx.get("daily") or {}
        temp = cur.get("temperature_2m")
        wind = cur.get("wind_speed_10m")
        code = cur.get("weather_code", 0)
        desc = WMO_CODES_RO.get(int(code), "vreme variabilă")
        tmax = (daily.get("temperature_2m_max") or [None])[0]
        tmin = (daily.get("temperature_2m_min") or [None])[0]
        now_str = datetime.now().strftime("%H:%M")
        return (
            f"### Live Weather & Time ({resolved_name})\n"
            f"- Local time: {now_str}\n"
            f"- Current temperature: {temp}°C ({desc}), wind {wind} km/h\n"
            f"- Today range: min {tmin}°C / max {tmax}°C"
        )
    except Exception as err:
        LOGGER.debug("Weather fetch failed for %s: %s", city_clean, err)
        return ""


async def gather_station_research(station: dict[str, Any]) -> str:
    """Gather all configured sources (websites, Facebook, RSS, topics, weather) concurrently."""
    sources = station.get("sources") or []
    city = str(station.get("city") or "")
    include_weather = bool(station.get("includeWeather", True))

    async with aiohttp.ClientSession() as session:
        tasks: list[asyncio.Future[Any] | asyncio.Coroutine[Any, Any, str]] = []
        topic_notes: list[str] = []

        if include_weather and city:
            tasks.append(fetch_live_weather(session, city))

        for src in sources:
            stype = str(src.get("type") or "topic").lower()
            val = str(src.get("value") or "").strip()
            label = str(src.get("label") or val).strip()
            if not val:
                continue
            if stype == "website":
                tasks.append(fetch_website_content(session, val))
            elif stype == "rss":
                tasks.append(fetch_rss_feed(session, val))
            elif stype == "facebook":
                tasks.append(fetch_facebook_source(session, val))
            else:
                topic_notes.append(f"- {label}: {val}")

        results = await asyncio.gather(*tasks, return_exceptions=True) if tasks else []

    sections: list[str] = []
    for res in results:
        if isinstance(res, str) and res.strip():
            sections.append(res.strip())

    if topic_notes:
        sections.append("### Topics & Editorial Brief\n" + "\n".join(topic_notes))

    if not sections:
        sections.append(
            f"### Station Editorial Topic\n- {station.get('name', 'AI Radio')}: "
            f"{station.get('slogan', '')} ({station.get('stationType', 'Show')})"
        )

    return "\n\n".join(sections)[:18000]
