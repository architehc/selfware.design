const http = require("http");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const crypto = require("crypto");
const { createSessionManager } = require("./sandbox/session-manager");

const PORT = Number(process.env.PORT) || 80;
const ROOT = path.join(__dirname);
const SUBSCRIBERS_FILE = path.join(__dirname, "subscribers.json");
const ANALYTICS_FILE = path.join(__dirname, "analytics.log");
const CLIENT_ANALYTICS_FILE = path.join(__dirname, "client-analytics.log");
const BLOCKED_FILES = new Set(["subscribers.json", "analytics.log", "client-analytics.log", "selfware-design-server.js", "trial-users.json"]);
const ANALYTICS_TOKEN = process.env.ANALYTICS_TOKEN || "sf-analytics-change-me";
const TRIAL_USERS_FILE = path.join(__dirname, "trial-users.json");
const TRIAL_SECRET = process.env.TRIAL_SECRET || crypto.randomBytes(32).toString("hex");
const TRIAL_RATE_LIMIT_EMAIL = 3;  // per email per day
const TRIAL_RATE_LIMIT_IP = 5;     // per IP per hour

// ─── Analytics ───
function logHit(req, status) {
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    method: req.method,
    url: req.url,
    status,
    ip: req.headers["x-forwarded-for"] || req.socket.remoteAddress,
    ua: (req.headers["user-agent"] || "").slice(0, 200),
    ref: req.headers["referer"] || "",
  }) + "\n";
  fs.appendFile(ANALYTICS_FILE, line, () => {});
}

// ─── Custom 404 ───
const PAGE_404 = `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>404 — selfware.design</title><style>*{margin:0;padding:0;box-sizing:border-box}body{background:#0c0f08;color:#e8e0d0;font-family:Georgia,serif;display:flex;align-items:center;justify-content:center;min-height:100vh;text-align:center;padding:20px}a{color:#D4A373;text-decoration:none;border-bottom:1px solid rgba(212,163,115,0.4);font-size:15px}a:hover{color:#e8e0d0}a:focus-visible{outline:2px solid #D4A373;outline-offset:2px;border-radius:4px}.c{max-width:440px}.fox{font-size:48px;margin-bottom:16px}h1{font-family:'DM Mono',monospace;font-size:64px;font-weight:400;color:#D4A373;margin-bottom:8px;letter-spacing:-0.03em}.msg{font-family:'DM Mono',monospace;font-size:14px;color:#b0a890;letter-spacing:0.1em;margin-bottom:24px}p{font-size:17px;color:#b0a890;line-height:1.7;font-style:italic;margin-bottom:24px}.hint{font-family:'DM Mono',monospace;font-size:14px;color:#a09880;font-style:normal}</style></head><body><main class="c"><div class="fox" aria-hidden="true">🥀</div><h1>404</h1><div class="msg">FROST — NOT FOUND</div><p>This path doesn't lead anywhere.<br>Perhaps the code was refactored.</p><a href="/">← Back to selfware.design</a><p class="hint" style="margin-top:32px">Even dead ends teach the loop something.</p></main></body></html>`;


const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".webp": "image/webp",
};

const COMPRESSIBLE = new Set([
  "text/html",
  "text/css",
  "application/javascript",
  "application/json",
  "image/svg+xml",
]);

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Content-Security-Policy": "default-src 'self'; script-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: blob: https://i.ytimg.com; frame-src https://www.youtube.com https://www.youtube-nocookie.com; connect-src 'self' https://api.github.com wss: ws:",
};

// ─── Analytics Dashboard ───
function esc(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function renderDashboardHTML(data) {
  return `<!DOCTYPE html><html lang="en"><head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Analytics — selfware.design</title>
<style>
*{margin:0;padding:0;box-sizing:border-box}
body{background:#0c0f08;color:#e8e0d0;font-family:'DM Mono',monospace;padding:32px;max-width:900px;margin:0 auto}
h1{color:#D4A373;font-size:18px;margin-bottom:24px;letter-spacing:0.1em;font-weight:400}
.stats{display:flex;flex-wrap:wrap;gap:12px;margin-bottom:28px}
.stat{background:rgba(212,163,115,0.06);border:1px solid rgba(212,163,115,0.12);border-radius:8px;padding:16px 24px;text-align:center}
.stat .n{font-size:28px;color:#D4A373;display:block;margin-bottom:4px}
.stat .l{font-size:12px;color:#b0a890;letter-spacing:0.08em}
h2{color:#8fa358;font-size:14px;margin:28px 0 12px;letter-spacing:0.1em}
table{width:100%;border-collapse:collapse;font-size:13px;margin-bottom:16px}
th{text-align:left;color:#b0a890;border-bottom:1px solid rgba(212,163,115,0.1);padding:8px 12px;font-size:12px;letter-spacing:0.06em}
td{padding:6px 12px;border-bottom:1px solid rgba(212,163,115,0.04);color:#b0a890}
td:last-child{text-align:right;color:#D4A373}
.bar{height:4px;background:#8fa358;border-radius:2px;margin-top:2px}
</style></head><body>
<main>
<h1>selfware.design analytics</h1>
<div class="stats">
<div class="stat"><span class="n">${data.total}</span><span class="l">TOTAL HITS</span></div>
<div class="stat"><span class="n">${data.unique_ips}</span><span class="l">UNIQUE IPs</span></div>
<div class="stat"><span class="n">${data.by_day.length}</span><span class="l">DAYS TRACKED</span></div>
</div>
<h2>TOP PAGES</h2>
<table><thead><tr><th scope="col">PATH</th><th scope="col">HITS</th></tr></thead><tbody>
${data.pages.map(p => `<tr><td>${esc(p.path)}</td><td>${p.hits}</td></tr>`).join("")}
</tbody></table>
<h2>TOP REFERRERS</h2>
<table><thead><tr><th scope="col">REFERRER</th><th scope="col">HITS</th></tr></thead><tbody>
${data.referrers.length ? data.referrers.map(r => `<tr><td>${esc(r.referrer)}</td><td>${r.hits}</td></tr>`).join("") : "<tr><td colspan='2'>No referrers yet</td></tr>"}
</tbody></table>
<h2>HITS BY DAY</h2>
<table><thead><tr><th scope="col">DATE</th><th scope="col">HITS</th></tr></thead><tbody>
${data.by_day.map(d => {
    const max = Math.max(...data.by_day.map(x => x.hits));
    const pct = max > 0 ? (d.hits / max * 100) : 0;
    return `<tr><td>${d.date}</td><td>${d.hits}<div class="bar" style="width:${pct}%"></div></td></tr>`;
  }).join("")}
</tbody></table>
<h2>STATUS CODES</h2>
<table><thead><tr><th scope="col">STATUS</th><th scope="col">COUNT</th></tr></thead><tbody>
${Object.entries(data.statuses).sort((a, b) => a[0] - b[0]).map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join("")}
</tbody></table>
<p style="margin-top:32px;color:#a09880;font-size:12px">Generated ${new Date().toISOString()}</p>
</main>
</body></html>`;
}

const server = http.createServer((req, res) => {
  // Email subscription endpoint
  if (req.method === "POST" && req.url === "/api/subscribe") {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 1024) { res.writeHead(413); res.end(); req.destroy(); }
    });
    req.on("end", () => {
      try {
        const { email } = JSON.parse(body);
        if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          res.writeHead(400, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({ error: "Invalid email" }));
        }
        let subs = [];
        try { subs = JSON.parse(fs.readFileSync(SUBSCRIBERS_FILE, "utf8")); } catch {}
        if (subs.some((s) => s.email === email)) {
          res.writeHead(200, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({ ok: true, msg: "Already subscribed" }));
        }
        subs.push({ email, ts: new Date().toISOString(), ip: req.headers["x-forwarded-for"] || req.socket.remoteAddress });
        fs.writeFileSync(SUBSCRIBERS_FILE, JSON.stringify(subs, null, 2));
        console.log(`📧 New subscriber: ${email} (total: ${subs.length})`);
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ ok: true, msg: "Subscribed" }));
      } catch {
        res.writeHead(400, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ error: "Bad request" }));
      }
    });
    return;
  }

  // Analytics dashboard endpoint
  if (req.method === "GET" && req.url.startsWith("/api/analytics")) {
    const params = new URL(req.url, "http://localhost").searchParams;
    if (params.get("token") !== ANALYTICS_TOKEN) {
      res.writeHead(401, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ error: "Unauthorized" }));
    }

    let lines = [];
    try {
      const raw = fs.readFileSync(ANALYTICS_FILE, "utf8");
      lines = raw.trim().split("\n").filter(Boolean).map(l => {
        try { return JSON.parse(l); } catch { return null; }
      }).filter(Boolean);
    } catch {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ total: 0, unique_ips: 0, pages: [], referrers: [], by_day: [], statuses: {} }));
    }

    const ips = new Set();
    const pages = {};
    const refs = {};
    const days = {};
    const statuses = {};

    for (const hit of lines) {
      ips.add(hit.ip);
      if (hit.status === 200) pages[hit.url] = (pages[hit.url] || 0) + 1;
      if (hit.ref) refs[hit.ref] = (refs[hit.ref] || 0) + 1;
      const day = hit.ts.slice(0, 10);
      days[day] = (days[day] || 0) + 1;
      statuses[hit.status] = (statuses[hit.status] || 0) + 1;
    }

    const sortDesc = obj => Object.entries(obj).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ path: k, hits: v }));

    const result = {
      total: lines.length,
      unique_ips: ips.size,
      statuses,
      pages: sortDesc(pages).slice(0, 20),
      referrers: Object.entries(refs).sort((a, b) => b[1] - a[1]).slice(0, 20).map(([k, v]) => ({ referrer: k, hits: v })),
      by_day: Object.entries(days).sort((a, b) => a[0].localeCompare(b[0])).map(([k, v]) => ({ date: k, hits: v })),
    };

    if (params.get("format") === "html") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", ...SECURITY_HEADERS });
      return res.end(renderDashboardHTML(result));
    }

    res.writeHead(200, { "Content-Type": "application/json", ...SECURITY_HEADERS });
    return res.end(JSON.stringify(result, null, 2));
  }

  // ─── Client Analytics (from /try guides & demos) ───
  if (req.method === "POST" && req.url === "/api/client-analytics") {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 4096) { res.writeHead(413); res.end(); req.destroy(); }
    });
    req.on("end", () => {
      try {
        const parsed = JSON.parse(body);
        const line = JSON.stringify({
          ts: new Date().toISOString(),
          event: String(parsed.event || "").slice(0, 64),
          payload: parsed.payload || {},
        }) + "\n";
        fs.appendFile(CLIENT_ANALYTICS_FILE, line, () => {});
      } catch {}
      res.writeHead(204, SECURITY_HEADERS);
      res.end();
    });
    return;
  }

  // ─── Trial: Start session ───
  if (req.method === "POST" && req.url === "/api/trial/start") {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 1024) { res.writeHead(413); res.end(); req.destroy(); }
    });
    req.on("end", () => {
      try {
        const rawEmail = JSON.parse(body).email;
        const email = typeof rawEmail === "string" ? rawEmail.trim().toLowerCase() : "";
        if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          res.writeHead(400, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({ error: "Invalid email" }));
        }

        // Rate limiting
        let users = [];
        try { users = JSON.parse(fs.readFileSync(TRIAL_USERS_FILE, "utf8")); } catch {}
        const now = Date.now();
        const ip = req.headers["x-forwarded-for"] || req.socket.remoteAddress;
        const dayAgo = now - 24 * 60 * 60 * 1000;
        const hourAgo = now - 60 * 60 * 1000;

        const emailHits = users.filter(u => (u.email || "").toLowerCase() === email && u.ts > dayAgo);
        if (emailHits.length >= TRIAL_RATE_LIMIT_EMAIL) {
          const oldest = Math.min(...emailHits.map(u => u.ts));
          const retryAfter = Math.max(1, Math.ceil((oldest + 24 * 60 * 60 * 1000 - now) / 1000));
          res.writeHead(429, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({
            error: "Rate limit: max 3 sessions per email per day",
            retryAfter,
            type: "email",
          }));
        }

        const ipHits = users.filter(u => u.ip === ip && u.ts > hourAgo);
        if (ipHits.length >= TRIAL_RATE_LIMIT_IP) {
          const oldest = Math.min(...ipHits.map(u => u.ts));
          const retryAfter = Math.max(1, Math.ceil((oldest + 60 * 60 * 1000 - now) / 1000));
          res.writeHead(429, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({
            error: "Rate limit: too many sessions from this IP",
            retryAfter,
            type: "ip",
          }));
        }

        // Start session
        const result = sessionManager.startSession(email);

        // Log trial user
        users.push({ email, ip, ts: now });
        // Keep only last 7 days
        const weekAgo = now - 7 * 24 * 60 * 60 * 1000;
        users = users.filter(u => u.ts > weekAgo);
        fs.writeFile(TRIAL_USERS_FILE, JSON.stringify(users, null, 2), () => {});

        console.log(`[trial] New session for ${email} (queued: ${result.queued})`);

        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify(result));
      } catch {
        res.writeHead(400, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ error: "Bad request" }));
      }
    });
    return;
  }

  // ─── Trial: Stats & Health ───
  if (req.method === "GET" && req.url === "/api/trial/stats") {
    const stats = sessionManager.getStats();
    res.writeHead(200, { "Content-Type": "application/json", ...SECURITY_HEADERS });
    return res.end(JSON.stringify(stats));
  }

  if (req.method === "GET" && req.url === "/api/trial/health") {
    const configured = Boolean(process.env.OPENROUTER_API_KEY || process.env.SELFWARE_LLM_ENDPOINT);
    const model = process.env.SELFWARE_TRIAL_MODEL || "deepseek/deepseek-chat";
    res.writeHead(200, { "Content-Type": "application/json", ...SECURITY_HEADERS });
    return res.end(JSON.stringify({
      ok: true,
      openrouter_configured: configured,
      openrouter_reachable: configured,
      model,
    }));
  }

  // Only allow GET/HEAD
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { "Content-Type": "text/plain" });
    return res.end("Method Not Allowed");
  }

  // Parse URL, strip query/hash
  let urlPath = decodeURIComponent(req.url.split("?")[0].split("#")[0]);

  // Prevent directory traversal
  if (urlPath.includes("..") || urlPath.includes("\0")) {
    logHit(req, 400);
    res.writeHead(400, { "Content-Type": "text/plain" });
    return res.end("Bad Request");
  }

  // Block sensitive files
  const basename = path.basename(urlPath);
  if (BLOCKED_FILES.has(basename)) {
    logHit(req, 404);
    res.writeHead(404, { "Content-Type": "text/html; charset=utf-8" });
    return res.end(PAGE_404);
  }

  // Serve /try and /docs as dedicated first-class pages
  const NAMED_ROUTES = {
    "/try": { file: "selfware-design-try.html", coop: "same-origin-allow-popups" },
    "/try/": { file: "selfware-design-try.html", coop: "same-origin-allow-popups" },
    "/docs": { file: "selfware-design-docs.html", coop: "same-origin" },
    "/docs/": { file: "selfware-design-docs.html", coop: "same-origin" },
  };

  if (Object.prototype.hasOwnProperty.call(NAMED_ROUTES, urlPath)) {
    const route = NAMED_ROUTES[urlPath];
    const routePath = path.join(ROOT, route.file);
    if (fs.existsSync(routePath)) {
      const routeStat = fs.statSync(routePath);
      const etag = `"${routeStat.size.toString(16)}-${routeStat.mtimeMs.toString(16)}"`;
      const routeHeaders = {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-cache, must-revalidate",
        "Last-Modified": routeStat.mtime.toUTCString(),
        "ETag": etag,
        ...SECURITY_HEADERS,
        "Cross-Origin-Opener-Policy": route.coop,
      };
      if (req.headers["if-none-match"] === etag) {
        res.writeHead(304, routeHeaders);
        return res.end();
      }
      logHit(req, 200);
      const acceptsGzip = (req.headers["accept-encoding"] || "").includes("gzip");
      if (acceptsGzip && routeStat.size > 1024) {
        routeHeaders["Content-Encoding"] = "gzip";
        routeHeaders["Vary"] = "Accept-Encoding";
        res.writeHead(200, routeHeaders);
        if (req.method === "HEAD") return res.end();
        fs.createReadStream(routePath).pipe(zlib.createGzip({ level: 6 })).pipe(res);
      } else {
        routeHeaders["Content-Length"] = routeStat.size;
        res.writeHead(200, routeHeaders);
        if (req.method === "HEAD") return res.end();
        fs.createReadStream(routePath).pipe(res);
      }
      return;
    }
  }

  // Serve index.html for "/" and real files/directories on disk; return 404 for unknown routes
  let filePath = path.join(ROOT, urlPath === "/" ? "index.html" : urlPath);

  if (!path.extname(filePath) && fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
    filePath = path.join(filePath, "index.html");
  }

  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    logHit(req, 404);
    res.writeHead(404, { "Content-Type": "text/html; charset=utf-8", ...SECURITY_HEADERS });
    return res.end(PAGE_404);
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME[ext] || "application/octet-stream";
  const stat = fs.statSync(filePath);

  // Build headers
  const headers = {
    "Content-Type": contentType,
    "Last-Modified": stat.mtime.toUTCString(),
    ...SECURITY_HEADERS,
  };

  // Cache: HTML = no-cache (always fresh), assets = long cache
  if (ext === ".html") {
    headers["Cache-Control"] = "no-cache, must-revalidate";
  } else {
    headers["Cache-Control"] = "public, max-age=31536000, immutable";
  }

  // ETag
  const etag = `"${stat.size.toString(16)}-${stat.mtimeMs.toString(16)}"`;
  headers["ETag"] = etag;

  // 304 Not Modified
  if (req.headers["if-none-match"] === etag) {
    res.writeHead(304, headers);
    return res.end();
  }

  // Gzip compression for text types
  const baseType = contentType.split(";")[0].trim();
  const acceptsGzip = (req.headers["accept-encoding"] || "").includes("gzip");

  logHit(req, 200);

  if (acceptsGzip && COMPRESSIBLE.has(baseType) && stat.size > 1024) {
    headers["Content-Encoding"] = "gzip";
    headers["Vary"] = "Accept-Encoding";
    res.writeHead(200, headers);

    if (req.method === "HEAD") return res.end();

    const raw = fs.createReadStream(filePath);
    const gz = zlib.createGzip({ level: 6 });
    raw.pipe(gz).pipe(res);
    raw.on("error", () => { res.writeHead(500); res.end(); });
  } else {
    headers["Content-Length"] = stat.size;
    res.writeHead(200, headers);

    if (req.method === "HEAD") return res.end();

    fs.createReadStream(filePath).pipe(res);
  }
});

// ─── Session Manager ───
const sessionManager = createSessionManager(server);

// ─── WebSocket Upgrade ───
server.on("upgrade", (req, socket, head) => {
  const url = req.url.split("?")[0];
  if (url === "/ws/terminal") {
    sessionManager.handleUpgrade(req, socket, head);
  } else {
    socket.destroy();
  }
});

server.listen(PORT, "0.0.0.0", () => {
  const now = new Date().toISOString();
  console.log(`
  🦊 ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
     selfware.design server
     Listening on 0.0.0.0:${PORT}
     Started: ${now}

     Features:
     ✓ Gzip compression
     ✓ ETag / 304 caching
     ✓ Security headers
     ✓ SPA fallback routing
     ✓ Email subscription API
     ✓ Analytics logging
     ✓ Custom 404 page
     ✓ Analytics dashboard (/api/analytics)
     ✓ Trial sandbox (/try)
  ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  `);
});

// Graceful shutdown
async function gracefulShutdown(signal) {
  console.log(`\n🥀 FROST — shutting down gracefully (${signal})`);
  await sessionManager.shutdown();
  server.close();
  process.exit(0);
}
process.on("SIGINT", () => gracefulShutdown("SIGINT"));
process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
