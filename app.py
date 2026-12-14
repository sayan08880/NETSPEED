"""
NETSPEED - Flask backend
Serves UI + ISP lookup that works both locally and on Render.
"""

from __future__ import annotations

import httpx
from flask import Flask, jsonify, render_template, request

app = Flask(__name__, static_folder="static", template_folder="templates")


def _client_ip() -> str | None:
    """Best-effort real visitor IP (works behind Render / Cloudflare / nginx)."""
    xff = request.headers.get("X-Forwarded-For", "")
    if xff:
        return xff.split(",")[0].strip() or None

    cf = request.headers.get("CF-Connecting-IP")
    if cf:
        return cf.strip()

    real = request.headers.get("X-Real-IP")
    if real:
        return real.strip()

    remote = (request.remote_addr or "").strip()
    # Localhost is useless for ISP lookup
    if remote in ("127.0.0.1", "::1", "localhost"):
        return None
    return remote or None


@app.route("/")
def index():
    return render_template("index.html")


@app.route("/api/health")
def health():
    return jsonify({"status": "ok", "app": "NETSPEED", "mode": "client-side"})


@app.route("/api/isp")
def isp():
    """
    Return ISP / IP / location for the visitor.

    - Locally: no useful client IP → call ipinfo without IP so it sees
      this machine's public IP (your home connection).
    - On Render: use X-Forwarded-For so we look up the *visitor*, not Render.
    """
    client_ip = _client_ip()

    if client_ip:
        url = f"https://ipinfo.io/{client_ip}/json"
    else:
        # Local dev: ipinfo sees the outbound public IP of this machine
        url = "https://ipinfo.io/json"

    try:
        with httpx.Client(timeout=10.0) as client:
            r = client.get(
                url,
                headers={"User-Agent": "NETSPEED/1.1", "Accept": "application/json"},
                follow_redirects=True,
            )
            if r.status_code == 200:
                data = r.json()
                org = (data.get("org") or data.get("hostname") or "UNKNOWN")
                if isinstance(org, str):
                    org = org.strip()
                return jsonify(
                    {
                        "isp": org or "UNKNOWN",
                        "ip": data.get("ip") or client_ip or "UNKNOWN",
                        "city": data.get("city") or "",
                        "region": data.get("region") or "",
                        "country": data.get("country") or "",
                        "source": "ipinfo",
                        "looked_up": client_ip or "auto (server outbound)",
                    }
                )
            return jsonify(
                {
                    "isp": "UNKNOWN",
                    "ip": client_ip or "UNKNOWN",
                    "city": "",
                    "region": "",
                    "country": "",
                    "error": f"ipinfo HTTP {r.status_code}",
                }
            )
    except Exception as e:
        return jsonify(
            {
                "isp": "UNKNOWN",
                "ip": client_ip or "UNKNOWN",
                "city": "",
                "region": "",
                "country": "",
                "error": str(e),
            }
        )


if __name__ == "__main__":
    print("NETSPEED → http://127.0.0.1:5000")
    app.run(host="0.0.0.0", port=5000, debug=False)
