# Universal AI Chatbot Platform

A standalone, multi-tenant, multilingual (Tamil & English) AI chatbot: FastAPI backend, RAG
document Q&A, application-database lookups, voice synthesis and an embeddable website widget.

This project is independent of the Receipt Extractor. It has its own virtual environment
(`venv/`), its own environment file and its own MongoDB database (`chatbot_platform_db`).
Detailed documentation lives in [`universal_chatbot/README.md`](universal_chatbot/README.md).

---

## Requirements

- Windows (the launcher is `run_chatbot.bat`)
- Python 3.10+
- A MongoDB cluster (Atlas or local)
- One Groq API key (optionally OpenRouter for the fallback provider)

## First-time setup

```bat
cd /d D:\Task\Chatbot_Platform

python -m venv venv
venv\Scripts\python -m pip install -r universal_chatbot\backend\requirements.txt
```

Create `universal_chatbot\backend\.env` from `universal_chatbot\backend\.env.example` and fill in:

```env
CHATBOT_GROQ_API_KEYS=key1,key2
CHATBOT_GROQ_MODEL=qwen/qwen3.8-27b
CHATBOT_MONGODB_URI=mongodb+srv://<user>:<password>@<cluster>/?retryWrites=true&w=majority
CHATBOT_MONGODB_DB_NAME=chatbot_platform_db
```

Seed the platform database once (creates `chatbot_platform_db` with the default tenant, the demo
website `site_demo`, an app connection and all indexes; it only upserts, so it is safe to re-run):

```bat
venv\Scripts\python universal_chatbot\backend\init_db.py
```

## Run

```bat
run_chatbot.bat
```

or directly:

```bat
venv\Scripts\python -m uvicorn universal_chatbot.backend.app.main:app --host 127.0.0.1 --port 8080 --reload
```

| Page | URL |
|---|---|
| Health check (MongoDB, AI keys, fallback provider) | http://localhost:8080/health |
| Widget demo page | http://localhost:8080/demo |
| Sample external website | http://localhost:8080/sample-site |
| Chatbot admin portal | http://localhost:8080/chatbot-admin |
| API docs (Swagger) | http://localhost:8080/docs |

## Tests

```bat
set PYTHONPATH=.
venv\Scripts\python -m pytest universal_chatbot\backend\tests -q
```

Current status: 35 passing. The suite covers encryption, multi-provider failover, document
chunking, RAG scoring, application database filtering, user isolation, voice synthesis, auth
session-token enforcement (401/403 cases), and the API endpoints.

### Concept → code map

| Chat workflow stage | Where it lives |
|---|---|
| Widget load & session init | `widget/widget.js` → `POST /api/v1/chat/init` (`chat_routes.init_chat_session`) |
| User sends a message | `POST /api/v1/chat/message` (`chat_routes.send_chat_message`) |
| External SQL / NL-to-SQL (role + user scoped) | `services/external_sql_service.py` |
| RAG / uploaded & project documents | `services/rag_service.py`, `api/v1/document_routes.py` |
| Local application database lookup | `application_adapters/mongodb_adapter.py` |
| AI response (Groq, automatic fallback) | `services/chat_orchestrator.py` → `ai/multi_provider.py` |
| Reply, citations & MongoDB persistence | `services/conversation_service.py` |
| Voice audio | `api/v1/voice_routes.py`, `services/voice_service.py` |
| Human handoff (Tawk.to) | `services/chat_orchestrator.py` (`HUMAN_SUPPORT_KEYWORDS`) |
| Session & user isolation | `widget/widget.js` (per-user storage keys, 800 ms host-user sync, `UniversalChatbot.logout/setUser`) |

## Authentication (session tokens)

Chat and admin API endpoints (chat `message`/`init`/`history`/`conversations`/`messages`, document
upload/list/delete, project data routes, package routes, `/chatbot-admin/*` and `/admin/*`) require
a signed session token. The token is an HS256 JWT verified with `CHATBOT_SECRET_KEY`; the accepted
headers are `Authorization: Bearer <token>` or `X-Chatbot-Token`. Identity (`user_id`, `role`) and
project scope (`website_id`) are read only from the verified token — values sent in the request body
or query are ignored/overridden.

A host application mints a token for a user with:

```bash
curl -X POST http://localhost:8080/api/v1/auth/session-token   -H "Content-Type: application/json" -H "X-Chatbot-Secret: <host secret>"   -d '{"user_id":"u1","role":"user","website_id":"site_demo"}'
```

The response contains the token. Demo/dev pages (`/demo`, `/sample-site`, `/chatbot-admin`) mint
dev-only tokens via `POST /api/v1/auth/demo-session` when `CHATBOT_ENV` is `development`/`dev`/`local`/`test`.

The widget picks up the token from the `data-user-token` attribute on the script tag, a `token`
URL parameter, `window.__CHATBOT_SESSION_TOKEN__`, or
`window.__CHATBOT_USER__.session_token`, and exposes `window.UniversalChatbot.setSessionToken`.

## Embedding the widget

### 1. Development / LAN (1-Line Embed — No Database Info Required)

Paste this inside `<body>` (before `</body>`) in any HTML or React `public/index.html` file. In development (`CHATBOT_ENV=development`), `widget.js` automatically fetches a session token and auto-provisions `data-website-id`:

```html
<script
  src="http://10.240.121.193:8080/widget.js"
  data-website-id="my_processing_project"
  data-website-name="Tekis Process Flow"
  async>
</script>
```

For other devices on your network to reach `10.240.121.193:8080`, start the server with `--host 0.0.0.0`:

```bat
venv\Scripts\python -m uvicorn universal_chatbot.backend.app.main:app --host 0.0.0.0 --port 8080 --reload
```

### 2. Production (With Signed Backend Token)

In production (`CHATBOT_ENV=production`), pass a backend-minted token via `data-user-token`:

```html
<script src="http://localhost:8080/widget.js" data-website-id="site_demo" data-user-token="<token>" async></script>
```

> **Note:** Voice output starts **muted** by default (pass `data-voice="unmuted"` to start unmuted). The widget talks to the server that served `widget.js`, so it must point at this app — never at the Receipt Extractor.

## Layout

```
Chatbot_Platform/
├── universal_chatbot/
│   ├── backend/
│   │   ├── app/            FastAPI app, AI providers, RAG, voice, admin, database layer
│   │   ├── tests/          platform test suite
│   │   ├── init_db.py      seeds chatbot_platform_db
│   │   ├── requirements.txt
│   │   └── .env            CHATBOT_* settings (not committed)
│   └── widget/             widget.js + demo page
├── sample_website/         sample site embedding the widget
├── chatbot_admin.html      multi-project admin dashboard
├── run_chatbot.bat
└── .env                    optional GROQ_* key fallback (not committed)
```

## Data

| Database | Contents |
|---|---|
| `chatbot_platform_db` | `tenants`, `websites`, `conversations`, `messages`, `user_documents`, `document_chunks`, `app_connections`, `questions`, indexes |
| `project_<id>_db` | Per-project isolated collections, created on first use |

The seeded app connection is a read-only, field-allowlisted link to the Receipt Extractor's
`receipt_db.Receipt_Extraction`. Edit or delete it in Chatbot Admin → App Connections.
