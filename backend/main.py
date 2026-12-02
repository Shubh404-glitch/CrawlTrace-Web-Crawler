from __future__ import annotations

import asyncio
import csv
import io
import json
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.responses import StreamingResponse, FileResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from openpyxl import Workbook

from .crawler import SiteCrawler, normalize_url, make_summary, DEFAULT_USER_AGENT
from . import overlay, auth

BASE_DIR = Path(__file__).resolve().parent.parent
FRONTEND_DIR = BASE_DIR / "frontend"

app = FastAPI(
    title="CrawlTrace",
    version="1.4.0",
    description="Domain-scoped website crawler with explicit robots.txt diagnostics",
)
auth.init_db()
SESSION_COOKIE = "crawltrace_session"
PUBLIC_API_PATHS = {
    "/api/health", "/api/auth/me", "/api/auth/login", "/api/auth/register",
    "/api/auth/logout", "/api/overlay/state", "/api/overlay/stop",
    "/api/overlay/event", "/api/overlay/events",
}


@app.middleware("http")
async def require_login(request: Request, call_next):
    path = request.url.path
    if path.startswith("/api/") and path not in PUBLIC_API_PATHS:
        user = auth.get_user(request.cookies.get(SESSION_COOKIE))
        if not user:
            from fastapi.responses import JSONResponse
            return JSONResponse(
                {"detail": "Please sign in to use the CrawlTrace workspace."},
                status_code=401,
            )
    return await call_next(request)


jobs: dict[str, dict[str, Any]] = {}


class CrawlRequest(BaseModel):
    url: str
    max_pages: int = Field(default=50, ge=1, le=500)
    delay: float = Field(default=0.5, ge=0.2, le=10)
    user_agent: str = Field(default=DEFAULT_USER_AGENT, min_length=5, max_length=256)


async def update_job(job_id: str, crawler: SiteCrawler):
    job = jobs[job_id]
    job["pages"] = [page.as_dict() for page in crawler.pages]
    job["visited"] = len(crawler.visited)
    job["queued"] = len(crawler.queue)
    job["discovered"] = crawler.total_discovered
    job["errors"] = list(crawler.errors[-100:])
    job["robots_status"] = crawler.robots_status
    job["robots_http_status"] = crawler.robots_http_status
    job["robots_url"] = crawler.robots_url
    job["paused"] = crawler.paused
    paragraphs = [item for page in crawler.pages for item in (page.paragraphs or [])]
    job["text_word_count"] = sum(page.word_count for page in crawler.pages)
    job["paragraph_count"] = len(paragraphs)
    job["text_summary"] = make_summary(paragraphs)
    job["updated_at"] = datetime.now(timezone.utc).isoformat()


class OverlayEvent(BaseModel):
    job_id: str
    page_url: str
    element: str = "text"
    word: str = ""
    context: str = ""
    href: str = ""
    page_title: str = ""
    timestamp: str = ""


@app.get("/api/overlay/state")
async def overlay_state():
    return overlay.state()


@app.post("/api/overlay/stop")
async def stop_overlay():
    overlay.stop()
    return {"status": "stopped"}


@app.post("/api/overlay/event")
async def overlay_event(payload: OverlayEvent):
    event = payload.model_dump()
    if not overlay.add_event(event):
        raise HTTPException(status_code=409, detail="Mouse crawler is not active for this job.")
    return {"status": "recorded"}


@app.get("/api/overlay/events")
async def overlay_events():
    return {"events": overlay.recent_events()}


class RegisterRequest(BaseModel):
    username: str = Field(min_length=3, max_length=32)
    email: str = Field(min_length=5, max_length=254)
    password: str = Field(min_length=10, max_length=128)


class LoginRequest(BaseModel):
    identifier: str = Field(min_length=1, max_length=254)
    password: str = Field(min_length=1, max_length=128)


@app.post("/api/auth/register")
async def register(payload: RegisterRequest, response: Response):
    try:
        user = auth.create_user(payload.username, payload.email, payload.password)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    token, expires = auth.create_session(user["id"])
    response.set_cookie(
        SESSION_COOKIE, token, httponly=True, samesite="strict", secure=False,
        max_age=7 * 24 * 60 * 60, path="/",
    )
    return {"status": "created", "user": user}


@app.post("/api/auth/login")
async def login(payload: LoginRequest, response: Response):
    user = auth.authenticate(payload.identifier, payload.password)
    if not user:
        raise HTTPException(status_code=401, detail="Incorrect username/email or password.")
    token, expires = auth.create_session(user["id"])
    response.set_cookie(
        SESSION_COOKIE, token, httponly=True, samesite="strict", secure=False,
        max_age=7 * 24 * 60 * 60, path="/",
    )
    return {"status": "authenticated", "user": user}


@app.get("/api/auth/me")
async def current_user(request: Request):
    user = auth.get_user(request.cookies.get(SESSION_COOKIE))
    if not user:
        raise HTTPException(status_code=401, detail="Not signed in.")
    return {"user": user}


@app.post("/api/auth/logout")
async def logout(request: Request, response: Response):
    auth.delete_session(request.cookies.get(SESSION_COOKIE))
    response.delete_cookie(SESSION_COOKIE, path="/")
    return {"status": "signed_out"}


@app.get("/login")
async def login_page(request: Request):
    if auth.get_user(request.cookies.get(SESSION_COOKIE)):
        return RedirectResponse("/", status_code=303)
    return FileResponse(FRONTEND_DIR / "login.html")


@app.get("/api/health")
async def health():
    return {"status": "ok", "service": "web-crawler", "version": "1.4.0"}


@app.post("/api/crawl")
async def start_crawl(payload: CrawlRequest):
    try:
        url = normalize_url(payload.url)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    active = [job for job in jobs.values() if job["status"] in ("queued", "running")]
    if active:
        raise HTTPException(
            status_code=409,
            detail="A crawl is already running. Stop it or wait for it to finish.",
        )

    job_id = str(uuid.uuid4())
    crawler = SiteCrawler(url, payload.max_pages, payload.delay, payload.user_agent)
    jobs[job_id] = {
        "id": job_id,
        "url": url,
        "status": "queued",
        "max_pages": payload.max_pages,
        "pages": [],
        "visited": 0,
        "queued": 1,
        "discovered": 1,
        "errors": [],
        "robots_status": "not_checked",
        "robots_http_status": None,
        "robots_url": "",
        "paused": False,
        "text_word_count": 0,
        "paragraph_count": 0,
        "text_summary": make_summary([]),
        "created_at": datetime.now(timezone.utc).isoformat(),
    }
    overlay.start(job_id, url)
    asyncio.create_task(run_job(job_id, crawler))
    return {"job_id": job_id, "status": "queued", "overlay": "active"}


@app.get("/api/crawl/{job_id}")
async def crawl_status(job_id: str):
    if job_id not in jobs:
        raise HTTPException(status_code=404, detail="Crawl job not found.")
    job = jobs[job_id]
    return {key: value for key, value in job.items() if key != "pages"}


@app.get("/api/crawl/{job_id}/results")
async def crawl_results(job_id: str):
    if job_id not in jobs:
        raise HTTPException(status_code=404, detail="Crawl job not found.")
    return {
        "job_id": job_id,
        "pages": jobs[job_id]["pages"],
        "errors": jobs[job_id]["errors"],
    }


@app.post("/api/crawl/{job_id}/stop")
async def stop_crawl(job_id: str):
    if job_id not in jobs:
        raise HTTPException(status_code=404, detail="Crawl job not found.")
    job = jobs[job_id]
    if job["status"] not in ("queued", "running"):
        return {"status": job["status"]}
    crawler = crawler_instances.get(job_id)
    if crawler:
        crawler.stop_requested = True
    overlay.stop(job_id)
    return {"status": "stopping", "overlay": "stopped"}


crawler_instances: dict[str, SiteCrawler] = {}


async def run_job(job_id: str, crawler: SiteCrawler):
    crawler_instances[job_id] = crawler
    try:
        jobs[job_id]["status"] = "running"
        await crawler.run(lambda current: update_job(job_id, current))
        if crawler.paused:
            jobs[job_id]["status"] = "paused"
        else:
            jobs[job_id]["status"] = "stopped" if crawler.stop_requested else "completed"
    except Exception as exc:
        jobs[job_id]["status"] = "failed"
        jobs[job_id]["errors"].append(f"{type(exc).__name__}: {str(exc)}")
    finally:
        await update_job(job_id, crawler)
        jobs[job_id]["finished_at"] = datetime.now(timezone.utc).isoformat()
        crawler_instances.pop(job_id, None)


def _get_job(job_id: str):
    if job_id not in jobs:
        raise HTTPException(status_code=404, detail="Crawl job not found.")
    return jobs[job_id]


@app.get("/api/crawl/{job_id}/export/{kind}")
async def export_results(job_id: str, kind: str):
    job = _get_job(job_id)
    pages = job["pages"]
    base_name = "crawler-results"

    if kind == "json":
        data = json.dumps(
            {"job": {key: value for key, value in job.items() if key != "pages"}, "pages": pages},
            ensure_ascii=False,
            indent=2,
        )
        return StreamingResponse(
            io.BytesIO(data.encode("utf-8")),
            media_type="application/json",
            headers={"Content-Disposition": f'attachment; filename="{base_name}.json"'},
        )

    columns = [
        "url", "final_url", "status_code", "content_type", "title", "description", "h1",
        "word_count", "paragraph_count", "response_time_ms", "internal_links", "external_links",
        "images", "documents", "text", "paragraphs", "summary", "error",
    ]

    if kind == "csv":
        output = io.StringIO()
        writer = csv.DictWriter(output, fieldnames=columns, extrasaction="ignore")
        writer.writeheader()
        for page in pages:
            row = dict(page)
            for field in ("internal_links", "external_links", "images", "documents", "paragraphs", "summary"):
                row[field] = json.dumps(row.get(field, []), ensure_ascii=False)
            writer.writerow(row)
        return StreamingResponse(
            io.BytesIO(output.getvalue().encode("utf-8-sig")),
            media_type="text/csv",
            headers={"Content-Disposition": f'attachment; filename="{base_name}.csv"'},
        )

    if kind == "xlsx":
        workbook = Workbook()
        sheet = workbook.active
        sheet.title = "Crawled Pages"
        sheet.append(columns)
        for page in pages:
            row = []
            for field in columns:
                value = page.get(field, "")
                if isinstance(value, (list, dict)):
                    value = json.dumps(value, ensure_ascii=False)
                row.append(value)
            sheet.append(row)
        sheet.freeze_panes = "A2"
        sheet.auto_filter.ref = sheet.dimensions
        output = io.BytesIO()
        workbook.save(output)
        output.seek(0)
        return StreamingResponse(
            output,
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={"Content-Disposition": f'attachment; filename="{base_name}.xlsx"'},
        )

    raise HTTPException(status_code=400, detail="Supported formats: csv, json, xlsx.")


@app.get("/")
async def index(request: Request):
    if not auth.get_user(request.cookies.get(SESSION_COOKIE)):
        return RedirectResponse("/login", status_code=303)
    return FileResponse(FRONTEND_DIR / "index.html")


app.mount("/", StaticFiles(directory=FRONTEND_DIR), name="frontend")
