/**
 * NETSPEED – client-side speed test
 * Download / upload / ping run in the browser against Cloudflare.
 * ISP is fetched via our Flask /api/isp proxy (uses the visitor's real IP).
 */
(function () {
  const $ = (id) => document.getElementById(id);

  const statusEl   = $("status");
  const downloadEl = $("download");
  const uploadEl   = $("upload");
  const pingEl     = $("ping");
  const jitterEl   = $("jitter");
  const ispEl      = $("isp");
  const ipEl       = $("ip");
  const locationEl = $("location");
  const progress   = $("progress-wrap");
  const btnTest    = $("btn-test");
  const btnLive    = $("btn-live");

  let running = false;
  let liveMode = false;
  let stopRequested = false;
  let cycle = 0;

  // Cloudflare public speed-test endpoints (same family as official speed.cloudflare.com)
  const CF_DOWN = "https://speed.cloudflare.com/__down";
  const CF_UP   = "https://speed.cloudflare.com/__up";

  function setStatus(msg) {
    statusEl.textContent = msg;
  }

  function resetValues() {
    downloadEl.textContent = "--";
    uploadEl.textContent   = "--";
    pingEl.textContent     = "--";
    jitterEl.textContent   = "--";
  }

  function setRunning(isRunning, isLive) {
    running = isRunning;
    liveMode = isLive;
    btnTest.disabled = isRunning;
    if (isLive) {
      btnLive.textContent = "STOP LIVE";
      btnLive.className = "btn btn-danger";
      btnLive.disabled = false;
    } else {
      btnLive.textContent = "LIVE TEST";
      btnLive.className = "btn btn-secondary";
      btnLive.disabled = isRunning;
    }
    progress.hidden = !isRunning;
  }

  function fmtMbps(mbps) {
    if (mbps < 0 || !isFinite(mbps)) return "TEST FAILED";
    return mbps.toFixed(2) + " MBPS";
  }

  function fmtMs(ms) {
    if (ms < 0 || !isFinite(ms)) return "UNAVAILABLE";
    return ms.toFixed(1) + " MS";
  }

  // ---------- ISP ----------
  // 1) Try our Flask proxy (correct on Render: uses visitor IP)
  // 2) Fallback: call ipinfo directly from the browser (works locally
  //    and when the proxy fails; ipinfo sees the browser's public IP)
  function applyIsp(data) {
    const org = (data.isp || data.org || "UNKNOWN").toString().trim();
    ispEl.textContent = org.toUpperCase();
    ipEl.textContent = data.ip || "--";
    const loc = [data.city, data.region, data.country].filter(Boolean).join(", ");
    locationEl.textContent = loc || "--";
  }

  async function fetchIsp() {
    // Path A: Flask proxy
    try {
      const res = await fetch("/api/isp", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        if (data.isp && data.isp !== "UNKNOWN") {
          applyIsp(data);
          return data;
        }
        // proxy returned UNKNOWN – try browser fallback
        console.warn("proxy ISP unknown, trying direct ipinfo", data);
      }
    } catch (e) {
      console.warn("proxy ISP failed", e);
    }

    // Path B: direct from browser (best for local, also good fallback)
    try {
      const res = await fetch("https://ipinfo.io/json", {
        cache: "no-store",
        headers: { Accept: "application/json" },
      });
      if (res.ok) {
        const data = await res.json();
        applyIsp({
          isp: data.org || data.hostname || "UNKNOWN",
          ip: data.ip,
          city: data.city,
          region: data.region,
          country: data.country,
        });
        return data;
      }
    } catch (e) {
      console.warn("direct ipinfo failed", e);
    }

    ispEl.textContent = "UNKNOWN";
    ipEl.textContent = "--";
    locationEl.textContent = "--";
    return null;
  }

  // ---------- Ping / Jitter (multiple small timed fetches) ----------
  async function measurePing(samples = 5) {
    const times = [];
    // Warm-up (discard)
    try {
      await fetch(CF_DOWN + "?bytes=0", { cache: "no-store", mode: "cors" });
    } catch (_) {}

    for (let i = 0; i < samples; i++) {
      if (stopRequested) break;
      const t0 = performance.now();
      try {
        await fetch(CF_DOWN + "?bytes=0&r=" + Math.random(), {
          cache: "no-store",
          mode: "cors",
        });
        times.push(performance.now() - t0);
      } catch (_) {
        // ignore single failure
      }
    }

    if (times.length === 0) return { ping: -1, jitter: -1 };

    const avg = times.reduce((a, b) => a + b, 0) / times.length;
    // Jitter ≈ average absolute deviation from mean (simple)
    const jitter =
      times.reduce((a, b) => a + Math.abs(b - avg), 0) / times.length;
    return { ping: avg, jitter };
  }

  // ---------- Download ----------
  async function measureDownload(bytes) {
    const url = CF_DOWN + "?bytes=" + bytes + "&r=" + Math.random();
    const t0 = performance.now();
    const res = await fetch(url, { cache: "no-store", mode: "cors" });
    if (!res.ok) throw new Error("Download HTTP " + res.status);
    const buf = await res.arrayBuffer();
    const elapsed = (performance.now() - t0) / 1000; // seconds
    if (elapsed <= 0) return -1;
    // bits / second / 1e6 = Mbps
    return (buf.byteLength * 8) / elapsed / 1e6;
  }

  // ---------- Upload ----------
  async function measureUpload(bytes) {
    // Create a blob of zeros (cheap)
    const data = new Blob([new Uint8Array(bytes)]);
    const t0 = performance.now();
    const res = await fetch(CF_UP + "?r=" + Math.random(), {
      method: "POST",
      body: data,
      cache: "no-store",
      mode: "cors",
      headers: { "Content-Type": "application/octet-stream" },
    });
    // Cloudflare often returns 200 even if body is discarded
    const elapsed = (performance.now() - t0) / 1000;
    if (elapsed <= 0) return -1;
    return (bytes * 8) / elapsed / 1e6;
  }

  // ---------- One full cycle ----------
  async function runOneCycle(isLive) {
    const downBytes = isLive ? 5_000_000 : 25_000_000;
    const upBytes   = isLive ? 2_000_000 : 10_000_000;

    setStatus(
      isLive
        ? "LIVE · DETECTING NETWORK (CYCLE " + cycle + ")..."
        : "DETECTING NETWORK INFORMATION..."
    );
    await fetchIsp();
    if (stopRequested) return;

    setStatus(isLive ? "LIVE · TESTING PING..." : "TESTING PING AND JITTER...");
    const { ping, jitter } = await measurePing(isLive ? 3 : 5);
    pingEl.textContent = fmtMs(ping);
    jitterEl.textContent = fmtMs(jitter);
    if (stopRequested) return;

    setStatus(isLive ? "LIVE · TESTING DOWNLOAD..." : "TESTING DOWNLOAD SPEED...");
    let down = -1;
    try {
      down = await measureDownload(downBytes);
    } catch (e) {
      console.warn("download failed", e);
    }
    downloadEl.textContent = fmtMbps(down);
    if (stopRequested) return;

    setStatus(isLive ? "LIVE · TESTING UPLOAD..." : "TESTING UPLOAD SPEED...");
    let up = -1;
    try {
      up = await measureUpload(upBytes);
    } catch (e) {
      console.warn("upload failed", e);
    }
    uploadEl.textContent = fmtMbps(up);

    setStatus(
      isLive
        ? "LIVE TEST · CYCLE " + cycle
        : "SPEED TEST COMPLETED"
    );
  }

  async function startTest(isLive) {
    if (running) return;
    stopRequested = false;
    cycle = 0;
    setRunning(true, isLive);
    resetValues();

    try {
      do {
        if (stopRequested) break;
        cycle += 1;
        await runOneCycle(isLive);
        if (!isLive) break;

        // short pause between live cycles
        for (let i = 0; i < 15; i++) {
          if (stopRequested) break;
          await new Promise((r) => setTimeout(r, 100));
        }
      } while (isLive && !stopRequested);
    } catch (err) {
      console.error(err);
      setStatus("TEST FAILED – CHECK NETWORK / CONSOLE");
    } finally {
      setRunning(false, false);
      if (stopRequested) setStatus("LIVE TEST STOPPED");
      else if (!isLive) setStatus("SPEED TEST COMPLETED");
    }
  }

  function stopLive() {
    stopRequested = true;
    setStatus("STOPPING LIVE TEST...");
    btnLive.disabled = true;
  }

  btnTest.addEventListener("click", () => startTest(false));
  btnLive.addEventListener("click", () => {
    if (liveMode) stopLive();
    else startTest(true);
  });

  // Pre-load ISP on page open (nice UX)
  fetchIsp().catch(() => {});
})();
