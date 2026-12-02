# CrawlTrace — Web Crawler 1.2

A local, domain-scoped website crawler with a dark dashboard, live progress, page graph, extracted metadata/content/links/images/document URLs, CSV/JSON/XLSX exports, and an optional mouse-controlled Chrome page crawler.

## Requirements
- Windows 10/11, macOS, or Linux
- Python 3.10 or newer
- Internet connection for installing Python packages and crawling public websites

## Windows quick start
1. Extract this ZIP.
2. Open the extracted `CrawlTrace-Web-Crawler-1.2` folder.
3. Double-click `start_windows.bat`.
4. Wait for dependency installation and the server startup message.
5. Open http://127.0.0.1:8000 in Google Chrome.
6. Install the included Chrome extension using the steps below.

The first launch creates `.venv` and installs packages. Later launches reuse it.

## macOS / Linux
From this folder run:
```bash
chmod +x start_unix.sh
./start_unix.sh
```
Then open http://127.0.0.1:8000.

## Usage
1. Enter a public website URL including `https://`.
2. Choose a maximum page count and request delay.
3. Press **Start crawl**.
4. Watch page discovery and extracted results.
5. Export collected page records as CSV, JSON or Excel (`.xlsx`).
6. The Chrome extension opens the target website in a separate tab and displays the mouse crawler over matching pages. Move your pointer over visible text to collect the word under the pointer, nearby visible text context, element type, page title, page URL and anchor link target when present.
7. Click **Stop crawling & hide mouse crawler** in the dashboard to stop collection and remove the on-page crawler.


## Install the mouse-controlled Chrome crawler (required for the on-page robot)
1. Start CrawlTrace with `start_windows.bat` and keep its terminal window open.
2. In Google Chrome, open `chrome://extensions`.
3. Turn on **Developer mode** (top-right).
4. Click **Load unpacked**.
5. Select the `chrome-extension` folder inside the extracted CrawlTrace folder.
6. Keep the extension enabled. Return to `http://127.0.0.1:8000`.
7. Enter a website and click **Start crawl**. The extension opens the target in a new tab; the articulated mechanical centipede follows your pointer over that website. Each paired leg has a three-joint lift, swing and plant cycle with alternating left/right timing; the legs visibly step rather than float.

If you installed the extension while the dashboard was already open, refresh the dashboard tab once. If the crawler does not appear, confirm the extension is enabled and that the dashboard is open at `http://127.0.0.1:8000` (not a different hostname or port).

### Mouse-crawler collection and privacy
- It records the visible word under the pointer, the nearby visible text context, the page URL, the HTML element type and timestamp. Observations appear in the dashboard's **Hovered text observations** table.
- Mouse observations are sampled and deduplicated (rather than posting every raw mousemove) to avoid flooding the local service.
- It does not read password fields, form values, text typed into inputs, or hidden page content. Avoid moving over sensitive/private content.
- The overlay remains active after the automatic page crawl completes. Only **Stop crawling & hide mouse crawler** stops it and removes it from the target page.
- The extension only activates on the target host and its subdomains. It needs access to websites you visit so it can display the overlay; Chrome will show the permissions when you load it.
- The extension communicates only with the local CrawlTrace service at `127.0.0.1:8000`; observations are held in local memory and are cleared when the app restarts.

## Mechanical centipede animation
- The overlay is drawn on a transparent, full-page canvas and never intercepts clicks or typing.
- The head tracks the pointer; plated body segments follow the actual pointer trail with smooth spacing.
- Every segment has independently timed left/right articulated legs. Each leg bends at a knee, lifts, swings forward and plants, with alternating gait timing, foot contact shadows and small glowing joints.
- The centipede remains visible after the HTTP crawl finishes and is removed only when the dashboard Stop button is pressed (or the extension/API is stopped).

## What is extracted
Page URL and final URL, HTTP status, content type, title, meta description, H1, headings, readable article text (up to 150,000 characters per page), word count, internal and external links, image URLs and alt text, document links, and response time.

## Important behavior and limitations
- Crawls the starting host and its subdomains only; external links are recorded but not followed.
- Checks the site's `robots.txt` for the configured user agent and skips disallowed pages.
- Uses a configurable delay (minimum 0.2 seconds), a maximum page limit (up to 500), and a 20-second request timeout.
- Only HTML/XHTML pages are parsed. PDFs and other documents are recorded as links, not downloaded or parsed.
- JavaScript-rendered content is not executed. Sites that require login, CAPTCHA, or block automated access may not be crawlable.
- Be respectful of site terms, copyright, privacy and applicable law. Crawl only sites you are authorized to access.
- This version stores jobs in memory. Restarting the app clears current crawl history.

## API
- `GET /api/health`
- `GET /api/overlay/state`
- `POST /api/overlay/stop`
- `POST /api/overlay/event`
- `GET /api/overlay/events`
- `POST /api/crawl`
- `GET /api/crawl/{job_id}`
- `GET /api/crawl/{job_id}/results`
- `POST /api/crawl/{job_id}/stop`
- `GET /api/crawl/{job_id}/export/csv`
- `GET /api/crawl/{job_id}/export/json`
- `GET /api/crawl/{job_id}/export/xlsx`

## Login and local account

CrawlTrace 1.4 opens a local sign-in page before the dashboard. On first launch, choose **Create an account** and register a username, email address, and password (minimum 10 characters). Passwords are stored as salted PBKDF2-HMAC-SHA256 hashes in a local SQLite database (`crawltrace_users.sqlite3`); passwords are never stored in plain text. Sessions use an HttpOnly, SameSite cookie and expire after 7 days. Use **Sign out** in the dashboard to end the session. The account database stays in this project folder on this computer; it is not a cloud account or multi-device login system.


## Version 1.4 — Text intelligence
- Extracts readable paragraphs, list items, quotations, section headings and visible article text from accessible HTML pages.
- Builds a transparent extractive summary, key points and frequent important terms from the collected text (no fabricated or externally generated claims).
- Shows aggregate word, page and paragraph counts in the Text Intelligence panel.
- CSV, JSON and Excel exports include extracted text, paragraph records and per-page summaries.
- The Chrome extension softly highlights paragraphs you have explored with the mouse. Unhighlighted paragraphs remain visible as areas to inspect next.
- HTTP 401/403/429 and other failures are recorded explicitly; blocked content is never represented as collected text. CrawlTrace does not bypass access controls, CAPTCHAs or robots.txt.

### Text extraction notes
The crawler prefers article/main content and falls back to the body when needed. It extracts server-delivered HTML; it does not execute page JavaScript or claim to extract text that a site has not delivered. Some publishers (including Britannica at times) may return HTTP 403 to automated requests. In that case the dashboard will show the HTTP status and diagnostic. Use sites and content you are authorized to access.
