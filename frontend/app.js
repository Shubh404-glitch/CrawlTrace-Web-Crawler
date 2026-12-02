
(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);

  const state = {
    jobId: null,
    timer: null,
    pages: [],
    errors: [],
    status: "idle",
    startedAt: null,
    lastPageCount: 0,
    overlayEvents: [],
    search: ""
  };

  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[ch]));

  const setText = (id, value) => {
    const el = $(id);
    if (el) el.textContent = value == null ? "" : String(value);
  };

  async function api(path, options = {}) {
    const response = await fetch(path, {
      credentials: "same-origin",
      ...options,
      headers: {
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        ...(options.headers || {})
      }
    });

    const type = response.headers.get("content-type") || "";
    const data = type.includes("application/json")
      ? await response.json()
      : await response.text();

    if (!response.ok) {
      const message = data && typeof data === "object"
        ? data.detail
        : data;
      throw new Error(message || `Request failed (${response.status})`);
    }

    return data;
  }

  function addActivity(message, kind = "info") {
    const list = $("activityList");
    if (!list) return;

    const empty = list.querySelector(".activity-empty");
    if (empty) empty.remove();

    const item = document.createElement("div");
    item.className = `activity-item activity-${kind}`;

    const time = new Date().toLocaleTimeString();

    item.innerHTML =
      `<span class="activity-time">${esc(time)}</span>` +
      `<span>${esc(message)}</span>`;

    list.prepend(item);

    while (list.children.length > 40) {
      list.lastElementChild.remove();
    }
  }

  function classifyMessages(messages) {
    const groups = {
      errors: [],
      robots: [],
      skipped: [],
      warnings: []
    };

    for (const raw of messages || []) {
      const message = String(raw);

      if (/ROBOTS DISALLOW/i.test(message)) {
        groups.robots.push(message);
      } else if (/^Skipped\b|non-HTML resource/i.test(message)) {
        groups.skipped.push(message);
      } else if (/robots\.txt|rate.?limit|permission unknown|unreachable|paused/i.test(message)) {
        groups.warnings.push(message);
      } else {
        groups.errors.push(message);
      }
    }

    return groups;
  }

  function renderDiagnostics(messages) {
    const target = $("errorsList");
    if (!target) return;

    const groups = classifyMessages(messages);

    const sections = [
      ["Actual errors", groups.errors, "diag-error"],
      ["Robots.txt restrictions", groups.robots, "diag-robots"],
      ["Skipped URLs / resources", groups.skipped, "diag-skipped"],
      ["Warnings", groups.warnings, "diag-warning"]
    ];

    const hasAny = sections.some((section) => section[1].length);

    if (!hasAny) {
      target.textContent = "No warnings or errors.";
      return;
    }

    target.innerHTML = sections
      .filter((section) => section[1].length)
      .map(([heading, items, cls]) =>
        `<section class="diagnostic-group ${cls}">` +
        `<h4>${esc(heading)} <span>${items.length}</span></h4>` +
        `<ul>` +
        items.slice(-50).map((item) => `<li>${esc(item)}</li>`).join("") +
        `</ul></section>`
      ).join("");
  }

  function getPageUrl(page) {
    return page.final_url || page.url || "";
  }

  function renderPages() {
    const body = $("resultsBody");
    if (!body) return;

    const filtered = state.pages.filter((page) => {
      const query = state.search.toLowerCase();

      return !query || [
        page.url,
        page.final_url,
        page.title,
        page.description,
        page.h1
      ].some((value) =>
        String(value || "").toLowerCase().includes(query)
      );
    });

    setText("resultCount", state.pages.length);
    setText(
      "tableSummary",
      `Showing ${filtered.length} of ${state.pages.length} pages`
    );

    if (!filtered.length) {
      body.innerHTML =
        `<tr><td colspan="5" class="empty-cell">` +
        `${state.pages.length
          ? "No pages match your search."
          : "No pages collected yet. Enter a website URL above to begin."}` +
        `</td></tr>`;
      return;
    }

    body.innerHTML = filtered.map((page) => {
      const url = getPageUrl(page);
      const title = page.title || page.h1 || "Untitled page";
      const status = page.status_code == null ? "—" : page.status_code;
      const words = page.word_count == null ? 0 : page.word_count;
      const duration = page.response_time_ms == null
        ? "—"
        : `${page.response_time_ms} ms`;

      return `
        <tr>
          <td class="url-cell">
            <a href="${esc(url)}" target="_blank" rel="noopener noreferrer">
              ${esc(url)}
            </a>
          </td>
          <td>${esc(status)}</td>
          <td>${esc(title)}</td>
          <td>${esc(words)}</td>
          <td>${esc(duration)}</td>
        </tr>
      `;
    }).join("");
  }

  function renderGraph() {
    const graph = $("graph");
    if (!graph) return;

    if (!state.pages.length) {
      graph.innerHTML = `
        <div class="graph-grid"></div>
        <div class="graph-empty">
          <div class="orbit">◎</div>
          <b>Waiting for a target</b>
          <span>Start a crawl to map discovered pages and their connections.</span>
        </div>
      `;
      return;
    }

    const pages = state.pages.slice(0, 24);
    const width = Math.max(graph.clientWidth || 600, 320);
    const height = 310;
    const cx = width / 2;
    const cy = height / 2;
    const radius = Math.min(width * 0.38, 125);

    const nodes = pages.map((page, index) => {
      if (index === 0) {
        return { x: cx, y: cy, page, root: true };
      }

      const angle =
        (2 * Math.PI * (index - 1)) /
        Math.max(1, pages.length - 1) - Math.PI / 2;

      return {
        x: cx + Math.cos(angle) * radius,
        y: cy + Math.sin(angle) * radius,
        page,
        root: false
      };
    });

    const lines = nodes.slice(1).map((node) =>
      `<line x1="${cx}" y1="${cy}" x2="${node.x}" y2="${node.y}" ` +
      `stroke="rgba(120,150,190,.35)" stroke-width="1"/>`
    ).join("");

    const circles = nodes.map((node) => {
      const label = (node.page.title || node.page.url || "Page")
        .replace(/^https?:\/\//, "")
        .slice(0, 22);

      return `
        <g>
          <circle
            cx="${node.x}"
            cy="${node.y}"
            r="${node.root ? 10 : 6}"
            fill="${node.root ? "#78b7ff" : "#6c7d9a"}"
            stroke="#dceaff"
            stroke-width="1"
          />
          <title>${esc(label)}</title>
        </g>
      `;
    }).join("");

    graph.innerHTML = `
      <div class="graph-grid"></div>
      <svg viewBox="0 0 ${width} ${height}"
           width="100%" height="100%"
           role="img"
           aria-label="Website page topology">
        ${lines}
        ${circles}
      </svg>
    `;
  }

  function renderTextIntelligence(status) {
    const pages = state.pages;

    const textPages = pages.filter((page) =>
      (page.text || "").trim() ||
      (page.paragraphs || []).length
    );

    const paragraphs = pages.flatMap((page) =>
      Array.isArray(page.paragraphs) ? page.paragraphs : []
    );

    const wordCount = Number(
      status.text_word_count ??
      pages.reduce((total, page) =>
        total + Number(page.word_count || 0), 0
      )
    );

    setText("textWordCount", wordCount.toLocaleString());
    setText("textPageCount", textPages.length);
    setText(
      "textSectionCount",
      Number(status.paragraph_count ?? paragraphs.length)
    );
    setText(
      "textParagraphCount",
      `${Number(status.paragraph_count ?? paragraphs.length)} paragraphs`
    );

    const summary = status.text_summary;
    const summaryElement = $("textSummary");

    if (summaryElement) {
      if (Array.isArray(summary)) {
        summaryElement.textContent = summary.join(" ");
      } else if (typeof summary === "string" && summary.trim()) {
        summaryElement.textContent = summary;
      } else {
        summaryElement.textContent = pages.length
          ? "Pages have been collected. No extractive summary is available yet."
          : "Start a crawl to extract article text and build an extractive summary from the collected content.";
      }
    }

    const keyPoints = $("textKeyPoints");

    if (keyPoints) {
      const points = Array.isArray(summary)
        ? summary
        : paragraphs.slice(0, 5);

      keyPoints.innerHTML = points.length
        ? points.slice(0, 5).map((point) =>
            `<li>${esc(typeof point === "string" ? point : point.text || "")}</li>`
          ).join("")
        : "<li>Waiting for readable text…</li>";
    }

    const termsElement = $("textTerms");

    if (termsElement) {
      const counts = new Map();

      const corpus = pages.map((page) =>
        page.text || (page.paragraphs || []).join(" ")
      ).join(" ");

      const stopWords = new Set(
        "the and for that with this from have are was were you your has had not but they their about into page website".split(" ")
      );

      (
        corpus.toLowerCase().match(/[a-z][a-z'-]{3,}/g) || []
      ).forEach((word) => {
        if (!stopWords.has(word)) {
          counts.set(word, (counts.get(word) || 0) + 1);
        }
      });

      const top = [...counts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 15);

      termsElement.textContent = top.length
        ? top.map(([word]) => word).join(" · ")
        : "—";
    }
  }

  function renderOverlayEvents(events) {
    const body = $("hoverBody");
    if (!body) return;

    setText("hoverCount", events.length);

    if (!events.length) {
      body.innerHTML = `
        <tr>
          <td colspan="6" class="empty-cell">
            Install the Chrome extension, start a crawl, then move your mouse over webpage text.
          </td>
        </tr>
      `;
      return;
    }

    body.innerHTML = events
      .slice()
      .reverse()
      .slice(0, 100)
      .map((event) => `
        <tr>
          <td>${esc(event.page_url || "")}</td>
          <td>${esc(event.word || "")}</td>
          <td>${esc(event.element || "")}</td>
          <td>${esc(event.context || "")}</td>
          <td>${esc(event.href || "")}</td>
          <td>${esc(event.timestamp || "")}</td>
        </tr>
      `).join("");
  }

  function updateMetrics(status) {
    const pages = state.pages;

    const links = pages.reduce((total, page) =>
      total + (Array.isArray(page.internal_links)
        ? page.internal_links.length
        : 0), 0
    );

    const images = pages.reduce((total, page) =>
      total + (Array.isArray(page.images)
        ? page.images.length
        : 0), 0
    );

    const documents = pages.reduce((total, page) =>
      total + (Array.isArray(page.documents)
        ? page.documents.length
        : 0), 0
    );

    setText("mPages", pages.length);
    setText("mLinks", links);
    setText("mImages", images);
    setText("mDocs", documents);

    setText("visitedText", `${Number(status.visited || 0)} visited`);
    setText("queueText", `${Number(status.queued || 0)} queued`);

    const maxPages = Number(status.max_pages || 0);

    const percentage = maxPages
      ? Math.min(
          100,
          Math.round(
            (Number(status.visited || 0) / maxPages) * 100
          )
        )
      : 0;

    setText("progressPct", `${percentage}%`);

    setText(
      "progressText",
      status.status === "completed" ? "Crawl completed" :
      status.status === "paused" ? "Crawl paused" :
      status.status === "failed" ? "Crawl failed" :
      status.status === "stopped" ? "Crawl stopped" :
      "Crawling website…"
    );

    const bar = $("progressBar");
    if (bar) bar.style.width = `${percentage}%`;

    setText(
      "crawlStatus",
      String(status.status || "idle").toUpperCase()
    );

    const stop = $("stopBtn");
    if (stop) {
      stop.disabled = !["queued", "running"].includes(status.status);
    }

    const pulse = $("activityPulse");
    if (pulse) {
      pulse.style.opacity =
        ["queued", "running"].includes(status.status) ? "1" : ".35";
    }

    setText(
      "mouseStatus",
      status.status === "running"
        ? "Mouse crawler: active for this crawl session"
        : "Mouse crawler: waiting for a crawl session"
    );
  }

  async function refresh() {
    if (!state.jobId) return;

    try {
      const [status, results] = await Promise.all([
        api(`/api/crawl/${encodeURIComponent(state.jobId)}`),
        api(`/api/crawl/${encodeURIComponent(state.jobId)}/results`)
      ]);

      state.pages = Array.isArray(results.pages)
        ? results.pages
        : [];

      state.errors = Array.isArray(status.errors)
        ? status.errors
        : (results.errors || []);

      updateMetrics(status);
      renderPages();
      renderGraph();
      renderTextIntelligence(status);
      renderDiagnostics(state.errors);

      if (state.pages.length > state.lastPageCount) {
        state.pages
          .slice(state.lastPageCount)
          .forEach((page) =>
            addActivity(
              `Fetched ${page.url || page.final_url || "a page"}`,
              "success"
            )
          );

        state.lastPageCount = state.pages.length;
      }

      if (
        ["completed", "stopped", "paused", "failed"]
          .includes(status.status)
      ) {
        stopPolling();

        addActivity(
          `Crawl ${status.status}. ${state.pages.length} page(s) collected.`,
          status.status === "failed" ? "error" : "success"
        );
      }
    } catch (error) {
      addActivity(error.message, "error");
      stopPolling();
    }
  }

  function stopPolling() {
    if (state.timer) {
      clearInterval(state.timer);
    }

    state.timer = null;
  }

  async function startCrawl() {
    const input = $("targetUrl");
    const url = input ? input.value.trim() : "";

    if (!url) {
      addActivity("Enter a website URL before starting.", "error");
      if (input) input.focus();
      return;
    }

    const button = $("startBtn");
    if (button) button.disabled = true;

    stopPolling();

    state.pages = [];
    state.errors = [];
    state.lastPageCount = 0;
    state.search = "";

    if ($("searchInput")) {
      $("searchInput").value = "";
    }

    renderPages();
    renderGraph();
    renderDiagnostics([]);

    try {
      const payload = {
        url,
        max_pages: Number($("maxPages")?.value || 50),
        delay: Number($("delay")?.value || 1)
      };

      const result = await api("/api/crawl", {
        method: "POST",
        body: JSON.stringify(payload)
      });

      state.jobId = result.job_id;
      state.status = result.status;

      addActivity(`Crawl queued for ${url}`);

      await refresh();

      state.timer = setInterval(refresh, 1200);
    } catch (error) {
      addActivity(error.message, "error");
      renderDiagnostics([error.message]);
    } finally {
      if (button) button.disabled = false;
    }
  }

  async function stopCrawl() {
    if (!state.jobId) return;

    const button = $("stopBtn");
    if (button) button.disabled = true;

    try {
      await api(
        `/api/crawl/${encodeURIComponent(state.jobId)}/stop`,
        { method: "POST" }
      );

      await api("/api/overlay/stop", {
        method: "POST"
      }).catch(() => null);

      addActivity("Stop requested.");

      await refresh();
    } catch (error) {
      addActivity(error.message, "error");
      if (button) button.disabled = false;
    }
  }

  function exportResults(kind) {
    if (!state.jobId) {
      addActivity(
        "Start a crawl and collect results before exporting.",
        "warning"
      );
      return;
    }

    window.location.href =
      `/api/crawl/${encodeURIComponent(state.jobId)}/export/${encodeURIComponent(kind)}`;
  }

  async function loadOverlayEvents() {
    try {
      const data = await api("/api/overlay/events");

      state.overlayEvents = Array.isArray(data.events)
        ? data.events
        : [];

      renderOverlayEvents(state.overlayEvents);
    } catch (_) {
      // Overlay events are optional when the extension is not connected.
    }
  }

  async function loadUser() {
    try {
      const data = await api("/api/auth/me");
      const user = data.user || {};
      const label = user.username || user.email || "Signed in";

      setText("signedUser", label);
      setText("userAvatar", label.slice(0, 2).toUpperCase());
    } catch (_) {
      setText("signedUser", "Signed in");
    }
  }

  async function signOut() {
    try {
      await api("/api/auth/logout", {
        method: "POST"
      });
    } finally {
      window.location.href = "/login";
    }
  }

  async function checkHealth() {
    const indicator = $("apiState");

    try {
      await api("/api/health");

      if (indicator) {
        indicator.textContent = "API connected";
      }
    } catch (_) {
      if (indicator) {
        indicator.textContent = "API unavailable";
      }
    }
  }

  function bind() {
    $("startBtn")?.addEventListener("click", startCrawl);

    $("targetUrl")?.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        startCrawl();
      }
    });

    $("stopBtn")?.addEventListener("click", stopCrawl);
    $("logoutBtn")?.addEventListener("click", signOut);

    $("searchInput")?.addEventListener("input", (event) => {
      state.search = event.target.value || "";
      renderPages();
    });

    document.querySelectorAll("[data-export]").forEach((button) => {
      button.addEventListener("click", () =>
        exportResults(button.dataset.export)
      );
    });

    window.addEventListener("resize", () => {
      if (state.pages.length) {
        renderGraph();
      }
    });
  }

  document.addEventListener("DOMContentLoaded", async () => {
    bind();

    await Promise.all([
      loadUser(),
      checkHealth(),
      loadOverlayEvents()
    ]);

    setInterval(loadOverlayEvents, 2500);
  });
})();
