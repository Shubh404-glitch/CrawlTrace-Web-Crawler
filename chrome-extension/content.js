(() => {
  if (window.__crawlTraceMouseCrawlerInstalled) return;
  window.__crawlTraceMouseCrawlerInstalled = true;

  const API_ORIGIN = "http://127.0.0.1:8000";
  const SEGMENTS = 17;
  const SPACING = 17;
  const trail = [];
  let active = false;
  let jobId = null;
  let targetHost = null;
  let lastSent = 0;
  let lastKey = "";
  let lastStateCheck = 0;
  let canvas = null;
  let ctx = null;
  let raf = 0;
  let pointer = { x: innerWidth * 0.5, y: innerHeight * 0.5, seen: false };
  let lastFrame = 0;
  let animationTime = 0;
  let resizeObserver = null;
  const exploredBlocks = new WeakSet();
  let exploredCount = 0;

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const mix = (a, b, t) => a + (b - a) * t;
  const hypot = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

  function createCanvas() {
    if (canvas) return;
    canvas = document.createElement("canvas");
    canvas.id = "crawltrace-mechanical-centipede";
    canvas.setAttribute("aria-hidden", "true");
    canvas.style.cssText = "position:fixed;inset:0;width:100vw;height:100vh;z-index:2147483647;pointer-events:none;overflow:hidden;";
    (document.documentElement || document.body).appendChild(canvas);
    ctx = canvas.getContext("2d", { alpha: true });
    resizeCanvas();
    window.addEventListener("resize", resizeCanvas, { passive: true });
    raf = requestAnimationFrame(drawFrame);
  }

  function resizeCanvas() {
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(innerWidth * dpr);
    canvas.height = Math.round(innerHeight * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function removeCanvas() {
    active = false;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    if (canvas) canvas.remove();
    canvas = null;
    ctx = null;
    trail.length = 0;
    window.removeEventListener("resize", resizeCanvas);
  }

  function pageAllowed() {
    return !!targetHost && (location.hostname === targetHost || location.hostname.endsWith(`.${targetHost}`));
  }

  function rememberPoint(x, y) {
    const last = trail[0];
    if (!last || Math.hypot(last.x - x, last.y - y) > 2.5) {
      trail.unshift({ x, y, t: performance.now() });
      if (trail.length > 900) trail.length = 900;
    }
  }

  // Return a point at a requested distance behind the cursor along its real path.
  function pointBehind(distance) {
    if (!trail.length) return { x: pointer.x, y: pointer.y, angle: 0 };
    let walked = 0;
    for (let i = 0; i < trail.length - 1; i++) {
      const a = trail[i], b = trail[i + 1];
      const d = hypot(a, b);
      if (walked + d >= distance) {
        const f = d ? (distance - walked) / d : 0;
        const x = mix(a.x, b.x, f), y = mix(a.y, b.y, f);
        return { x, y, angle: Math.atan2(a.y - b.y, a.x - b.x) };
      }
      walked += d;
    }
    const tail = trail[trail.length - 1];
    return { x: tail.x, y: tail.y, angle: 0 };
  }

  function roundedRect(c, x, y, w, h, r) {
    c.beginPath();
    c.roundRect(x, y, w, h, r);
  }

  function drawLeg(c, x, y, angle, side, phase, scale, index) {
    // Each leg has three articulated joints and a distinct lift/swing/plant cycle.
    const cycle = phase + index * 0.82 + (side > 0 ? 0 : Math.PI);
    const step = Math.sin(cycle);
    const lift = Math.max(0, Math.cos(cycle)) * 7.5 * scale;
    const stride = step * 5.8 * scale;
    const ca = Math.cos(angle), sa = Math.sin(angle);
    const nx = -sa * side, ny = ca * side;
    const tx = ca, ty = sa;
    const hip = { x: x + nx * 5.5 * scale, y: y + ny * 5.5 * scale };
    const knee = {
      x: hip.x + nx * (8.5 * scale + lift * 0.2) + tx * (stride * 0.45),
      y: hip.y + ny * (8.5 * scale + lift * 0.2) + ty * (stride * 0.45) - lift * 0.55
    };
    const foot = {
      x: hip.x + nx * (17 * scale + lift * 0.25) + tx * stride,
      y: hip.y + ny * (17 * scale + lift * 0.25) + ty * stride - lift
    };
    const plantedY = foot.y + lift;

    c.save();
    c.lineCap = "round";
    c.lineJoin = "round";
    // Ground contact shadow and small planted-foot mark.
    c.globalAlpha = 0.22;
    c.fillStyle = "#02040b";
    c.beginPath(); c.ellipse(foot.x, plantedY + 2, 4.8 * scale, 1.8 * scale, 0, 0, Math.PI * 2); c.fill();
    c.globalAlpha = 1;
    c.strokeStyle = "#080d1c"; c.lineWidth = 4.5 * scale;
    c.beginPath(); c.moveTo(hip.x, hip.y); c.lineTo(knee.x, knee.y); c.lineTo(foot.x, foot.y); c.stroke();
    c.strokeStyle = side > 0 ? "#b8f5ff" : "#8a74ff"; c.lineWidth = 2.15 * scale;
    c.beginPath(); c.moveTo(hip.x, hip.y); c.lineTo(knee.x, knee.y); c.lineTo(foot.x, foot.y); c.stroke();
    c.fillStyle = "#e8ff55";
    c.beginPath(); c.arc(knee.x, knee.y, 1.65 * scale, 0, Math.PI * 2); c.fill();
    c.strokeStyle = "#f1ff78"; c.lineWidth = 2.2 * scale;
    c.beginPath(); c.moveTo(foot.x - tx * 2.6 * scale, foot.y); c.lineTo(foot.x + tx * 2.6 * scale, foot.y); c.stroke();
    c.restore();
  }

  function drawSegment(c, p, index, time) {
    const scale = 1 - index * 0.018;
    const angle = p.angle;
    const w = (index === 0 ? 14 : 13.3 - index * 0.16) * scale;
    const h = (index === 0 ? 17 : 15.5) * scale;
    const phase = time * 0.012;
    c.save();
    c.translate(p.x, p.y);
    c.rotate(angle);

    if (index < SEGMENTS - 1) {
      drawLeg(c, 0, 0, angle, -1, phase, scale, index);
      drawLeg(c, 0, 0, angle, 1, phase, scale, index);
    }

    // Outer dark shell, neon rim and inset plated armour.
    c.shadowColor = index < 3 ? "#b5f52c" : "#7a55ff";
    c.shadowBlur = 12 - index * 0.35;
    roundedRect(c, -w / 2, -h / 2, w, h, 3.5 * scale);
    c.fillStyle = "#070b18"; c.fill();
    c.shadowBlur = 0;
    c.lineWidth = 1.45 * scale;
    c.strokeStyle = index < 3 ? "#efff55" : "#b7a2ff"; c.stroke();
    roundedRect(c, -w / 2 + 2 * scale, -h / 2 + 2 * scale, w - 4 * scale, h - 4 * scale, 2 * scale);
    const grad = c.createLinearGradient(-w / 2, -h / 2, w / 2, h / 2);
    grad.addColorStop(0, index < 4 ? "#f1ff70" : "#b9a0ff");
    grad.addColorStop(0.45, index < 4 ? "#8cda40" : "#7655e8");
    grad.addColorStop(1, "#17233c");
    c.fillStyle = grad; c.fill();
    c.strokeStyle = "rgba(255,255,255,.78)"; c.lineWidth = 0.65 * scale;
    c.beginPath(); c.moveTo(-w * .25, -h * .22); c.lineTo(w * .23, -h * .22); c.stroke();
    c.fillStyle = "#10152a";
    c.fillRect(-1.5 * scale, -h * .15, 3 * scale, h * .3);
    c.restore();
  }

  function drawHead(c, p, time) {
    c.save(); c.translate(p.x, p.y); c.rotate(p.angle);
    c.shadowColor = "#eaff49"; c.shadowBlur = 22;
    c.fillStyle = "#10172a"; c.strokeStyle = "#efff58"; c.lineWidth = 2;
    c.beginPath(); c.ellipse(0, 0, 11, 10, 0, 0, Math.PI * 2); c.fill(); c.stroke();
    c.shadowBlur = 8; c.fillStyle = "#dfff4f";
    c.beginPath(); c.arc(3, -3.2, 2.5, 0, Math.PI * 2); c.arc(3, 3.2, 2.5, 0, Math.PI * 2); c.fill();
    c.strokeStyle = "#a98bff"; c.lineWidth = 1.8; c.lineCap = "round";
    const twitch = Math.sin(time * .018) * 2;
    c.beginPath(); c.moveTo(7, -5); c.quadraticCurveTo(15, -13 + twitch, 19, -16 + twitch);
    c.moveTo(7, 5); c.quadraticCurveTo(15, 13 - twitch, 19, 16 - twitch); c.stroke();
    c.restore();
  }

  function drawParticles(c, points, time) {
    c.save();
    for (let i = 0; i < points.length; i += 2) {
      const p = points[i];
      const pulse = 0.35 + (Math.sin(time * .006 + i) + 1) * .25;
      c.globalAlpha = pulse * (1 - i / (points.length * 1.5));
      c.fillStyle = i % 4 ? "#a78bfa" : "#eaff56";
      c.shadowColor = c.fillStyle; c.shadowBlur = 7;
      c.beginPath(); c.arc(p.x + Math.sin(time * .002 + i) * 3, p.y + Math.cos(time * .002 + i) * 3, 1.1, 0, Math.PI * 2); c.fill();
    }
    c.restore();
  }

  function drawFrame(now) {
    if (!active || !ctx) return;
    const dt = Math.min(40, now - (lastFrame || now));
    lastFrame = now; animationTime += dt;
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    if (pointer.seen && trail.length) {
      const points = [];
      for (let i = 0; i < SEGMENTS; i++) points.push(pointBehind(i * SPACING));
      drawParticles(ctx, points, animationTime);
      // A fine luminous spine makes the connected segmented body readable.
      ctx.save(); ctx.beginPath();
      points.forEach((p, i) => { if (!i) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y); });
      ctx.strokeStyle = "rgba(160,120,255,.23)"; ctx.lineWidth = 5; ctx.shadowColor = "#8b5cf6"; ctx.shadowBlur = 13; ctx.stroke(); ctx.restore();
      for (let i = points.length - 1; i >= 1; i--) drawSegment(ctx, points[i], i, animationTime);
      drawHead(ctx, points[0], animationTime);
    }
    raf = requestAnimationFrame(drawFrame);
  }

  function ensureHighlightStyle() {
    if (document.getElementById("crawltrace-explored-style")) return;
    const style = document.createElement("style"); style.id = "crawltrace-explored-style";
    style.textContent = `.crawltrace-explored{background:linear-gradient(90deg,rgba(168,240,106,.16),rgba(112,216,232,.07))!important;outline:1px solid rgba(168,240,106,.32)!important;outline-offset:2px!important;border-radius:3px!important;transition:background .15s ease!important}`;
    (document.head || document.documentElement).appendChild(style);
  }
  function markExplored(element) {
    const block = element?.closest("p,li,blockquote,article section,main section,[role=article]") || element;
    if (!block || exploredBlocks.has(block)) return;
    exploredBlocks.add(block); block.classList.add("crawltrace-explored"); exploredCount++;
    block.setAttribute("data-crawltrace-explored", "true");
  }

  function getTextAtPoint(x, y) {
    let range = null;
    if (document.caretRangeFromPoint) range = document.caretRangeFromPoint(x, y);
    else if (document.caretPositionFromPoint) {
      const pos = document.caretPositionFromPoint(x, y);
      if (pos) { range = document.createRange(); range.setStart(pos.offsetNode, pos.offset); range.collapse(true); }
    }
    if (!range || !range.startContainer || range.startContainer.nodeType !== Node.TEXT_NODE) return null;
    const node = range.startContainer, parent = node.parentElement;
    if (!parent || parent.closest("input,textarea,select,button,[contenteditable='true'],[type='password'],script,style,noscript,[hidden],[aria-hidden='true']")) return null;
    const text = (node.textContent || "").replace(/\s+/g, " ").trim();
    if (!text) return null;
    const offset = clamp(range.startOffset, 0, Math.max(0, text.length - 1));
    const before = text.slice(0, offset), after = text.slice(offset);
    const left = before.match(/[^\s]+$/)?.[0] || "", right = after.match(/^[^\s]+/)?.[0] || "";
    const word = `${left}${right}`.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "").slice(0, 100);
    const block = parent.closest("p,li,blockquote,article section,main section,[role=article]") || parent;
    const context = (block.innerText || block.textContent || text).replace(/\s+/g, " ").trim().slice(0, 1200);
    markExplored(block);
    const anchor = parent.closest("a[href]");
    return { word, context, element: parent.tagName.toLowerCase(), href: anchor ? anchor.href : "" };
  }

  function sendObservation(data) {
    const now = Date.now();
    const key = `${location.href}|${data.word}|${data.context}|${data.href}`;
    if (!data.word || now - lastSent < 300 || key === lastKey) return;
    lastSent = now; lastKey = key;
    chrome.runtime.sendMessage({ type: "CRAWLTRACE_RECORD", event: {
      job_id: jobId, page_url: location.href, page_title: document.title,
      element: data.element, word: data.word, context: data.context,
      href: data.href, timestamp: new Date().toISOString()
    }});
  }

  document.addEventListener("mousemove", event => {
    if (!active) return;
    pointer.x = event.clientX; pointer.y = event.clientY; pointer.seen = true;
    rememberPoint(pointer.x, pointer.y);
    const data = getTextAtPoint(event.clientX, event.clientY);
    if (data) sendObservation(data);
  }, { passive: true });

  async function checkState() {
    const now = Date.now();
    if (now - lastStateCheck < 850) return;
    lastStateCheck = now;
    try {
      const state = await new Promise(resolve => chrome.runtime.sendMessage({ type: "CRAWLTRACE_GET_STATE" }, resolve));
      const host = state?.target_url ? new URL(state.target_url).hostname : null;
      const shouldRun = Boolean(state?.active && host && (location.hostname === host || location.hostname.endsWith(`.${host}`)));
      if (shouldRun) {
        jobId = state.job_id; targetHost = host;
        if (!active) { active = true; createCanvas(); ensureHighlightStyle(); }
      } else if (active) removeCanvas();
    } catch { /* Extension may be reloading; next poll retries. */ }
  }

  setInterval(checkState, 700);
  checkState();
})();
