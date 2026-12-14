# NETSPEED (Flask + client-side tests)

Internet speed tester that measures **your real connection** in the browser.

- **Backend**: Python Flask (serves UI + ISP proxy)
- **Frontend**: HTML / CSS / JS
- Download, upload and ping run **in the visitor’s browser** against Cloudflare
- ISP / IP / location come from the visitor’s real public IP (via `/api/isp`)

## Why this works on Render

Earlier versions ran the tests on the server. On Render that meant you saw Render’s network, not yours.

This version:

| Metric        | Where it runs                          |
|---------------|----------------------------------------|
| Download      | Your browser → Cloudflare              |
| Upload        | Your browser → Cloudflare              |
| Ping / Jitter | Your browser (timed fetches)           |
| ISP / IP      | Flask proxy using the visitor’s IP     |

## Deploy on Render

**Build Command**
```bash
pip install -r requirements.txt
```

**Start Command**
```bash
gunicorn app:app --bind 0.0.0.0:$PORT --workers 1 --threads 4 --timeout 120
```

Root directory: leave empty (or the folder that contains `app.py`).

## Local run

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python app.py
```

Open http://127.0.0.1:5000

## Project layout

```
NETSPEED-flask/
├── app.py
├── requirements.txt
├── README.md
├── templates/
│   └── index.html
└── static/
    ├── style.css
    └── app.js
```
