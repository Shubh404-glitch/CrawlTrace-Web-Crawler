from __future__ import annotations

import asyncio
import re
import time
from collections import Counter, deque
from dataclasses import asdict, dataclass
from typing import Any
from urllib.parse import urldefrag, urljoin, urlparse
from urllib.robotparser import RobotFileParser

import httpx
from bs4 import BeautifulSoup

DEFAULT_USER_AGENT = "CrawlTrace/1.4 (mailto:shubhsharma6600@gmail.com)"
DOCUMENT_EXTENSIONS = {
    ".pdf", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx",
    ".txt", ".csv", ".rtf", ".odt", ".ods", ".odp",
}
STOP_WORDS = set(
    "a an and are as at be been but by can could did do does for from had has have "
    "he her hers him his how i if in into is it its may might more most my no not of "
    "on or our out over she should so than that the their them then there these they "
    "this those to was we were what when where which who will with would you your".split()
)


def normalize_url(url: str) -> str:
    url, _ = urldefrag(url.strip())
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ValueError("Enter a valid http:// or https:// URL.")
    return url


def host_key(url: str) -> str:
    return (urlparse(url).hostname or "").lower().removeprefix("www.")


def is_same_domain(url: str, root_host: str) -> bool:
    host = host_key(url)
    return host == root_host or host.endswith("." + root_host)


def extension(url: str) -> str:
    name = urlparse(url).path.lower().rsplit("/", 1)[-1]
    return "." + name.rsplit(".", 1)[-1] if "." in name else ""


def make_summary(paragraphs: list[dict[str, str]], limit: int = 4) -> dict[str, Any]:
    sentences: list[str] = []
    for item in paragraphs:
        sentences.extend(re.split(r"(?<=[.!?])\s+", item.get("text", "")))
    sentences = [re.sub(r"\s+", " ", s).strip() for s in sentences if len(s.split()) >= 7]
    if not sentences:
        return {
            "summary": "No readable article text was extracted from this page.",
            "key_points": [],
            "important_terms": [],
        }
    words = re.findall(r"[A-Za-z][A-Za-z'-]{2,}", " ".join(sentences).lower())
    counts = Counter(w for w in words if w not in STOP_WORDS)
    ranked = sorted(counts, key=lambda w: (-counts[w], w))[:8]
    scored = []
    for index, sentence in enumerate(sentences):
        tokens = re.findall(r"[A-Za-z][A-Za-z'-]{2,}", sentence.lower())
        score = sum(counts.get(token, 0) for token in tokens) / max(len(tokens), 1)
        scored.append((score, index, sentence))
    chosen = sorted(sorted(scored, reverse=True)[:limit], key=lambda item: item[1])
    points = [sentence for _, _, sentence in chosen]
    return {"summary": " ".join(points), "key_points": points, "important_terms": ranked}


@dataclass
class Page:
    url: str
    final_url: str
    status_code: int | None
    content_type: str
    title: str
    description: str
    h1: str
    headings: list[str]
    text: str
    word_count: int
    internal_links: list[str]
    external_links: list[str]
    images: list[dict[str, str]]
    documents: list[str]
    response_time_ms: int
    error: str = ""
    paragraphs: list[dict[str, str]] | None = None
    paragraph_count: int = 0
    summary: dict[str, Any] | None = None

    def as_dict(self) -> dict[str, Any]:
        return asdict(self)


class SiteCrawler:
    def __init__(self, start_url: str, max_pages: int, delay: float, user_agent: str):
        self.start_url = normalize_url(start_url)
        self.root_host = host_key(self.start_url)
        self.max_pages = max(1, min(int(max_pages), 500))
        self.delay = max(0.2, min(float(delay), 10.0))
        self.user_agent = (user_agent or DEFAULT_USER_AGENT).strip()[:256]
        self.pages: list[Page] = []
        self.visited: set[str] = set()
        self.queue: deque[str] = deque([self.start_url])
        self.errors: list[str] = []
        self.total_discovered = 1
        self.stop_requested = False
        self.paused = False
        self.started_at = time.time()

        self._robots: RobotFileParser | None = None
        self.robots_status = "not_checked"
        self.robots_http_status: int | None = None
        self.robots_url = ""

    async def _load_robots(self, client: httpx.AsyncClient) -> None:
        parsed = urlparse(self.start_url)
        self.robots_url = f"{parsed.scheme}://{parsed.netloc}/robots.txt"
        parser = RobotFileParser()
        parser.set_url(self.robots_url)

        try:
            response = await client.get(self.robots_url, timeout=12)
            self.robots_http_status = response.status_code
            status = response.status_code

            if 200 <= status < 300:
                parser.parse(response.text.splitlines())
                self.robots_status = "verified"
            elif status in (404, 410):
                # RFC 9309: an unavailable robots.txt (404/410) may be treated as
                # having no rules. This is different from a 403 access denial.
                parser.parse(["User-agent: *", "Allow: /"])
                self.robots_status = "unavailable"
                self.errors.append(
                    f"ROBOTS TXT UNAVAILABLE (HTTP {status}): no robots.txt file was found. "
                    "Continuing under the crawler's documented unavailable-file policy."
                )
            elif status in (401, 403):
                # Do not invent a Disallow rule. Keep permission unknown and fail closed.
                parser.parse(["User-agent: *", "Disallow: /"])
                self.robots_status = "unknown"
                self.paused = True
                self.errors.append(
                    f"ROBOTS CHECK UNKNOWN (HTTP {status}): the server denied access to "
                    "robots.txt. This does not prove the target page is disallowed, but "
                    "CrawlTrace is pausing because it cannot verify the site's rules."
                )
            elif status == 429:
                parser.parse(["User-agent: *", "Disallow: /"])
                self.robots_status = "rate_limited"
                self.paused = True
                retry_after = response.headers.get("Retry-After")
                suffix = f" Retry-After: {retry_after}." if retry_after else ""
                self.errors.append(
                    "ROBOTS CHECK RATE-LIMITED (HTTP 429): the server asked the crawler "
                    f"to slow down. Crawl paused.{suffix}"
                )
            elif 400 <= status < 500:
                # Other client errors are not interpreted as explicit robots rules.
                parser.parse(["User-agent: *", "Disallow: /"])
                self.robots_status = "unknown"
                self.paused = True
                self.errors.append(
                    f"ROBOTS CHECK UNKNOWN (HTTP {status}): robots.txt could not be "
                    "verified. Crawl paused for safety; this is not an explicit Disallow rule."
                )
            else:
                # 5xx responses mean the robots service is unreachable; fail closed.
                parser.parse(["User-agent: *", "Disallow: /"])
                self.robots_status = "unreachable"
                self.paused = True
                self.errors.append(
                    f"ROBOTS CHECK UNAVAILABLE (HTTP {status}): the server returned an "
                    "error. Crawl paused until the site's rules can be checked."
                )
        except httpx.HTTPError as exc:
            parser.parse(["User-agent: *", "Disallow: /"])
            self.robots_status = "unreachable"
            self.paused = True
            self.errors.append(
                "ROBOTS CHECK FAILED: CrawlTrace could not retrieve robots.txt "
                f"({type(exc).__name__}). Permission is unknown, so crawling is paused."
            )

        self._robots = parser

    def _allowed_by_robots(self, url: str) -> bool:
        # Unknown/unreachable robots status is handled by pausing before page requests.
        return self._robots is None or self._robots.can_fetch(self.user_agent, url)

    async def run(self, progress_callback):
        headers = {
            "User-Agent": self.user_agent,
            "Accept": "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5",
            "Accept-Language": "en-US,en;q=0.8",
        }
        limits = httpx.Limits(max_connections=5, max_keepalive_connections=3)
        timeout = httpx.Timeout(20, connect=10)

        async with httpx.AsyncClient(
            headers=headers,
            follow_redirects=True,
            limits=limits,
            timeout=timeout,
        ) as client:
            await self._load_robots(client)

            if self.paused:
                self.total_discovered = len(self.visited) + len(self.queue)
                await progress_callback(self)
                return self.pages

            while self.queue and len(self.pages) < self.max_pages and not self.stop_requested and not self.paused:
                url = self.queue.popleft()
                if url in self.visited:
                    continue
                self.visited.add(url)

                if not self._allowed_by_robots(url):
                    self.errors.append(
                        f"ROBOTS DISALLOW: the verified robots.txt rules prohibit crawling this URL: {url}"
                    )
                    await progress_callback(self)
                    continue

                started = time.perf_counter()
                page: Page | None = None
                try:
                    response = await client.get(url)
                    elapsed = int((time.perf_counter() - started) * 1000)
                    content_type = response.headers.get("content-type", "").split(";")[0].lower()
                    status = response.status_code

                    if status >= 400:
                        message = (
                            f"HTTP {status}: the website refused or could not serve this page. "
                            "No page text was collected. This is a page-request response, "
                            "not a robots.txt Disallow rule."
                        )
                        self.errors.append(f"{message} URL: {url}")
                        page = Page(
                            url, str(response.url), status, content_type, "", "", "", [], "", 0,
                            [], [], [], [], elapsed, message, [], 0, make_summary([])
                        )
                        if status == 429:
                            self.paused = True
                            retry_after = response.headers.get("Retry-After")
                            suffix = f" Retry-After: {retry_after}." if retry_after else ""
                            self.errors.append(
                                "CRAWL PAUSED: the website returned HTTP 429 rate limiting."
                                + suffix
                            )
                    elif "html" not in content_type and "xhtml" not in content_type:
                        self.errors.append(
                            f"Skipped non-HTML resource ({status}, {content_type or 'unknown type'}): {url}"
                        )
                        await progress_callback(self)
                        await asyncio.sleep(self.delay)
                        continue
                    else:
                        soup = BeautifulSoup(response.text, "html.parser")
                        for node in soup(["script", "style", "noscript", "svg", "iframe", "template"]):
                            node.decompose()
                        for node in soup.select(
                            "header, footer, nav, aside, form, [role=navigation], [aria-hidden=true]"
                        ):
                            node.decompose()

                        title = soup.title.get_text(" ", strip=True) if soup.title else ""
                        desc_tag = soup.find("meta", attrs={"name": re.compile("^description$", re.I)})
                        description = (desc_tag.get("content") or "").strip() if desc_tag else ""
                        headings = [h.get_text(" ", strip=True) for h in soup.find_all(re.compile(r"^h[1-6]$"))]
                        h1_tag = soup.find("h1")
                        h1 = h1_tag.get_text(" ", strip=True) if h1_tag else ""
                        content_root = soup.find("article") or soup.find("main") or soup.body or soup

                        paragraphs: list[dict[str, str]] = []
                        for node in content_root.find_all(["p", "li", "blockquote"]):
                            value = re.sub(r"\s+", " ", node.get_text(" ", strip=True)).strip()
                            if len(value.split()) >= 5 and len(value) >= 35:
                                heading = node.find_previous(re.compile(r"^h[1-6]$"))
                                paragraphs.append({
                                    "section": heading.get_text(" ", strip=True) if heading else "",
                                    "text": value,
                                    "source_url": str(response.url),
                                })

                        if not paragraphs:
                            for node in content_root.find_all("div"):
                                value = re.sub(r"\s+", " ", node.get_text(" ", strip=True)).strip()
                                if 35 <= len(value) <= 5000 and len(value.split()) >= 8 and not node.find(["div", "p", "li"]):
                                    paragraphs.append({"section": "", "text": value, "source_url": str(response.url)})

                        seen_text: set[str] = set()
                        clean_paragraphs: list[dict[str, str]] = []
                        char_total = 0
                        for item in paragraphs:
                            key = item["text"]
                            if key in seen_text or char_total + len(key) > 150000:
                                continue
                            seen_text.add(key)
                            clean_paragraphs.append(item)
                            char_total += len(key)
                        paragraphs = clean_paragraphs[:1500]
                        text = "\n\n".join(item["text"] for item in paragraphs)
                        if not text:
                            text = re.sub(r"\s+", " ", content_root.get_text(" ", strip=True)).strip()[:150000]

                        internal: set[str] = set()
                        external: set[str] = set()
                        images: list[dict[str, str]] = []
                        documents: set[str] = set()
                        for anchor in soup.find_all("a", href=True):
                            absolute = urljoin(str(response.url), anchor["href"].strip())
                            absolute, _ = urldefrag(absolute)
                            parsed_link = urlparse(absolute)
                            if parsed_link.scheme not in ("http", "https"):
                                continue
                            ext = extension(absolute)
                            if ext in DOCUMENT_EXTENSIONS:
                                documents.add(absolute)
                            elif is_same_domain(absolute, self.root_host):
                                internal.add(absolute)
                            else:
                                external.add(absolute)

                        for img in soup.find_all("img"):
                            src = img.get("src") or img.get("data-src") or img.get("data-lazy-src") or ""
                            if src:
                                images.append({
                                    "url": urljoin(str(response.url), src),
                                    "alt": (img.get("alt") or "").strip(),
                                })

                        page = Page(
                            url, str(response.url), status, content_type, title, description, h1,
                            headings[:150], text[:150000], len(re.findall(r"\b\w+\b", text)),
                            sorted(internal), sorted(external), images[:300], sorted(documents),
                            elapsed, "", paragraphs, len(paragraphs), make_summary(paragraphs),
                        )
                        for link in sorted(internal):
                            if (
                                link not in self.visited
                                and link not in self.queue
                                and len(self.pages) + len(self.queue) < self.max_pages
                            ):
                                self.queue.append(link)

                except httpx.HTTPError as exc:
                    message = f"{type(exc).__name__}: {str(exc)[:200]}"
                    self.errors.append(f"{url}: {message}")
                    page = Page(
                        url, url, None, "", "", "", "", [], "", 0, [], [], [], [],
                        int((time.perf_counter() - started) * 1000), message, [], 0, make_summary([])
                    )
                except Exception as exc:
                    self.errors.append(f"{url}: {type(exc).__name__}: {str(exc)[:200]}")

                if page is not None:
                    self.pages.append(page)
                self.total_discovered = len(self.visited) + len(self.queue)
                await progress_callback(self)
                if not self.paused:
                    await asyncio.sleep(self.delay)

        return self.pages
