# Universal AI Chatbot Platform

A standalone, multi-tenant, multilingual (Tamil & English) AI Chatbot platform with RAG document
processing, application database retrieval, voice synthesis, and an embeddable widget.

This project is independent of the Receipt Extractor repository it used to live in. It has its own
virtual environment, its own environment file, and its own MongoDB database (`chatbot_platform_db`).

---

## 🚀 Quick Start (Windows)

### 1. Create the virtual environment (once)

```bat
py -m venv venv
venv\Scripts\python -m pip install -r universal_chatbot\backend\requirements.txt
```

### 2. Seed the platform database (once)

Creates `chatbot_platform_db` with the default tenant (`ten_default`), demo website (`site_demo`),
demo app connection, and all collection indexes. Safe to re-run (it only upserts).

```bat
venv\Scripts\python universal_chatbot\backend\init_db.py
```

### 3. Run the platform

Double-click `run_chatbot.bat`, or from this folder:

```bat
venv\Scripts\python -m uvicorn universal_chatbot.backend.app.main:app --host 127.0.0.1 --port 8080 --reload
```

---

## 🌐 Access Points & URLs

| Description | URL | Notes |
|---|---|---|
| **Interactive Widget Demo** | http://localhost:8080/demo | Demo page simulating an external site embedding the chatbot |
| **Sample Website** | http://localhost:8080/sample-site | Standalone sample site with candidate login + widget |
| **Chatbot Admin Portal** | http://localhost:8080/chatbot-admin | Multi-project admin dashboard |
| **Swagger API Docs** | http://localhost:8080/docs | Test chat, document, voice, package, and admin endpoints |
| **Platform Health Check** | http://localhost:8080/health | MongoDB connectivity, AI keys, fallback provider |
| **Widget JavaScript** | http://localhost:8080/widget.js | Embed snippet for any external HTML / React / Vue page |

---

## 💻 How to Embed the Widget on Any Website

Add this single `<script>` tag before the closing `</body>` tag of any page:

```html
<!-- Universal AI Chatbot Embed Snippet -->
<script
  src="http://localhost:8080/widget.js"
  data-website-id="site_demo"
  async>
</script>
```

The widget always talks to the server that served `widget.js`, so embeds only work against this
project's server (port 8080), not against the Receipt Extractor API.

### Features available out-of-the-box in the Widget

1. **🌐 Language Switcher** — switch between English and தமிழ் at any moment.
2. **🎙️ Voice Assistant** — speak in Tamil or English; click 🔊 **Listen** to read answers aloud.
3. **📎 Document Upload** — attach a PDF, TXT, or CSV for session-scoped Q&A.
4. **🏢 Application Data** — queries an external MongoDB collection through the "App Connections"
   configuration of the project (read-only, field-allowlisted).
5. **🤝 Human Handoff** — integrates with Tawk.to or escalates to a human agent on request.

---

## ⚙️ Configuration

The platform settings are read from `universal_chatbot/backend/.env` (all `CHATBOT_*` variables).
The optional `GROQ_API_KEY` / `GROQ_FALLBACK_API_KEY` fallback is read from this folder's `.env`.

```env
# universal_chatbot/backend/.env
CHATBOT_GROQ_API_KEYS=your_groq_api_key_1,your_groq_api_key_2
CHATBOT_GROQ_MODEL=qwen/qwen3.8-27b

CHATBOT_FALLBACK_PROVIDER=openrouter
CHATBOT_FALLBACK_API_KEY=your_openrouter_key

CHATBOT_MONGODB_URI=mongodb+srv://<user>:<password>@<cluster>/?retryWrites=true&w=majority
CHATBOT_MONGODB_DB_NAME=chatbot_platform_db
```

Data layout in MongoDB (same cluster, separate databases):

| Database | Owner | Contents |
|---|---|---|
| `chatbot_platform_db` | this project | `tenants`, `websites`, `conversations`, `messages`, `user_documents`, `document_chunks`, `app_connections`, `questions`, platform indexes |
| `project_<id>_db` | this project | Per-project isolated collections, auto-provisioned on first use |

`CHATBOT_DEFAULTS` are in `universal_chatbot/backend/.env.example`; copy it to `.env` for a fresh setup.

---

## 🧪 Running Automated Unit Tests

From this folder:

```powershell
cmd /c "set PYTHONPATH=. && .\venv\Scripts\pytest universal_chatbot/backend/tests/"
```

or with Graphviz-free plain invocation:

```bat
set PYTHONPATH=.
venv\Scripts\python -m pytest universal_chatbot\backend\tests -q
```

The suite covers encryption, multi-provider failover, document chunking, RAG scoring, application
database filtering, user isolation, voice synthesis, and API endpoints.

---

## 📁 Layout

```
Chatbot_Platform/
├── universal_chatbot/          # the platform package (keep this name — imports rely on it)
│   ├── backend/
│   │   ├── app/                # FastAPI app, AI providers, RAG, voice, admin, database layer
│   │   ├── tests/              # platform test suite
│   │   ├── init_db.py          # seeds chatbot_platform_db
│   │   ├── requirements.txt
│   │   └── .env                # CHATBOT_* settings (not committed)
│   └── widget/                 # embeddable widget (widget.js) + demo page
├── sample_website/             # sample external site embedding the widget
├── chatbot_admin.html          # multi-project admin dashboard
├── run_chatbot.bat
├── .env                        # optional GROQ_* key fallback (not committed)
└── venv/                       # virtual environment (not committed)
```
