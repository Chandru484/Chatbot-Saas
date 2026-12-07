from docx import Document
from docx.shared import Inches, Pt, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.section import WD_SECTION
from docx.enum.table import WD_TABLE_ALIGNMENT, WD_CELL_VERTICAL_ALIGNMENT
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.enum.style import WD_STYLE_TYPE

OUT = "Chatbot_Platform_Learning_Guide.docx"

NAVY = "17365D"
BLUE = "2F75B5"
PALE = "EAF2F8"
GRID = "D9E2F3"
GRAY = "595959"


def shade(cell, fill):
    tc_pr = cell._tc.get_or_add_tcPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:fill"), fill)
    tc_pr.append(shd)


def set_cell_margins(cell, top=100, start=110, bottom=100, end=110):
    tc = cell._tc
    tcPr = tc.get_or_add_tcPr()
    tcMar = tcPr.first_child_found_in("w:tcMar")
    if tcMar is None:
        tcMar = OxmlElement("w:tcMar")
        tcPr.append(tcMar)
    for m, v in (("top", top), ("start", start), ("bottom", bottom), ("end", end)):
        node = tcMar.find(qn(f"w:{m}"))
        if node is None:
            node = OxmlElement(f"w:{m}")
            tcMar.append(node)
        node.set(qn("w:w"), str(v))
        node.set(qn("w:type"), "dxa")


def set_repeat_table_header(row):
    trPr = row._tr.get_or_add_trPr()
    tblHeader = OxmlElement("w:tblHeader")
    tblHeader.set(qn("w:val"), "true")
    trPr.append(tblHeader)


def set_font(run, size=None, bold=None, color=None, italic=None):
    run.font.name = "Aptos"
    run._element.rPr.rFonts.set(qn("w:ascii"), "Aptos")
    run._element.rPr.rFonts.set(qn("w:hAnsi"), "Aptos")
    if size: run.font.size = Pt(size)
    if bold is not None: run.bold = bold
    if color: run.font.color.rgb = RGBColor.from_string(color)
    if italic is not None: run.italic = italic


def add_hyperlink(paragraph, text, url):
    part = paragraph.part
    r_id = part.relate_to(url, "http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink", is_external=True)
    hyperlink = OxmlElement("w:hyperlink")
    hyperlink.set(qn("r:id"), r_id)
    new_run = OxmlElement("w:r")
    rPr = OxmlElement("w:rPr")
    color = OxmlElement("w:color"); color.set(qn("w:val"), "0563C1"); rPr.append(color)
    u = OxmlElement("w:u"); u.set(qn("w:val"), "single"); rPr.append(u)
    new_run.append(rPr)
    t = OxmlElement("w:t"); t.text = text; new_run.append(t)
    hyperlink.append(new_run)
    paragraph._p.append(hyperlink)


def add_para(doc, text="", style=None, before=0, after=7, keep=False):
    p = doc.add_paragraph(style=style)
    p.paragraph_format.space_before = Pt(before)
    p.paragraph_format.space_after = Pt(after)
    p.paragraph_format.line_spacing = 1.16
    if keep: p.paragraph_format.keep_with_next = True
    r = p.add_run(text)
    set_font(r, 10.3, color="202020")
    return p


def add_bullet(doc, text, level=0):
    p = doc.add_paragraph(style="List Bullet" if level == 0 else "List Bullet 2")
    p.paragraph_format.space_after = Pt(3)
    p.paragraph_format.line_spacing = 1.1
    r = p.add_run(text); set_font(r, 10)
    return p


def add_heading(doc, text, level=1):
    p = doc.add_paragraph(style=f"Heading {level}")
    p.paragraph_format.space_before = Pt(15 if level == 1 else 10)
    p.paragraph_format.space_after = Pt(6)
    p.paragraph_format.keep_with_next = True
    r = p.add_run(text); set_font(r, 15 if level == 1 else 12, bold=True, color="000000")
    return p


def add_table(doc, headers, rows, widths=None):
    table = doc.add_table(rows=1, cols=len(headers))
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    table.style = "Table Grid"
    table.autofit = False
    hdr = table.rows[0]
    set_repeat_table_header(hdr)
    for i, value in enumerate(headers):
        cell = hdr.cells[i]
        cell.text = ""
        shade(cell, NAVY)
        set_cell_margins(cell)
        cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
        r = cell.paragraphs[0].add_run(str(value)); set_font(r, 9.2, bold=True, color="FFFFFF")
        if widths: cell.width = Inches(widths[i])
    for ri, row in enumerate(rows):
        cells = table.add_row().cells
        for i, value in enumerate(row):
            cell = cells[i]
            cell.text = ""
            if ri % 2 == 1: shade(cell, PALE)
            set_cell_margins(cell)
            cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
            p = cell.paragraphs[0]
            p.paragraph_format.space_after = Pt(0)
            r = p.add_run(str(value)); set_font(r, 8.9, color="202020")
            if widths: cell.width = Inches(widths[i])
    doc.add_paragraph().paragraph_format.space_after = Pt(2)
    return table


def add_code(doc, text):
    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(3); p.paragraph_format.space_after = Pt(7)
    p.paragraph_format.left_indent = Inches(.22); p.paragraph_format.right_indent = Inches(.15)
    p.paragraph_format.line_spacing = 1.0
    pPr = p._p.get_or_add_pPr(); shd = OxmlElement("w:shd"); shd.set(qn("w:fill"), "F3F6F8"); pPr.append(shd)
    r = p.add_run(text); r.font.name = "Consolas"; r._element.rPr.rFonts.set(qn("w:ascii"), "Consolas"); r.font.size = Pt(8.4); r.font.color.rgb = RGBColor.from_string("203040")
    return p


def page_break(doc): doc.add_page_break()


doc = Document()
sec = doc.sections[0]
sec.top_margin = Inches(.68); sec.bottom_margin = Inches(.65)
sec.left_margin = Inches(.72); sec.right_margin = Inches(.72)

styles = doc.styles
styles["Normal"].font.name = "Aptos"; styles["Normal"].font.size = Pt(10.3)
for name in ["Title", "Heading 1", "Heading 2", "Heading 3"]:
    styles[name].font.name = "Aptos"; styles[name].font.color.rgb = RGBColor(0,0,0)

# footer
footer = sec.footer.paragraphs[0]
footer.alignment = WD_ALIGN_PARAGRAPH.CENTER
fr = footer.add_run("Universal AI Chatbot Platform learning guide  |  Generated from the current project source")
set_font(fr, 8, color=GRAY)

# Cover
p = doc.add_paragraph(style="Title")
p.paragraph_format.space_before = Pt(118); p.paragraph_format.space_after = Pt(12)
r = p.add_run("Universal AI Chatbot Platform Learning Guide"); set_font(r, 28, bold=True, color="000000")
p = doc.add_paragraph(); p.paragraph_format.space_after = Pt(18)
r = p.add_run("A code grounded explanation of the architecture, technologies, request flow, security model, data layer, RAG pipeline, and a study path.")
set_font(r, 14, color=GRAY)
add_para(doc, "Purpose. This guide teaches the project you have now, not a generic chatbot template. It explains what each component does, how the pieces connect, where to read the implementation, and which concepts to learn next.", after=12)
add_table(doc, ["What this project is", "What it is not"], [["A reusable, multi tenant website chatbot platform with Tamil and English support, document Q and A, guarded application data retrieval, voice output, and an embeddable widget.", "It is not currently an embedding based vector search system. Its RAG retrieval uses token and keyword overlap scoring over stored chunks."]], [3.45,3.45])
add_para(doc, "Evidence base. The guide was prepared by reading the repository’s README files, requirements, application modules, API routes, tests, widget, database helpers, and the supplied SQL Server schema guide. External learning links are official documentation, checked on 05 December 2026.", after=0)
page_break(doc)

add_heading(doc, "How to use this guide")
add_para(doc, "Read Sections 1 through 4 first to understand the system end to end. Then choose the specialization that interests you: backend API work, data and security, AI and RAG, frontend widget, or operations. Each section names the relevant files so you can learn by tracing the running code.")
add_heading(doc, "Learning order", 2)
add_table(doc, ["Phase", "Learn", "Why it comes now"], [
    ["1 Foundation", "HTTP, JSON, Python, JavaScript, SQL basics", "Every feature crosses a browser and an API boundary."],
    ["2 Backend", "FastAPI routing, Pydantic models, dependency injection, async", "These define and run the public API."],
    ["3 Data and auth", "MongoDB, indexes, JWT, authorization, encryption", "The chatbot handles tenant scoped and user scoped data."],
    ["4 AI pipeline", "Prompting, RAG, chunking, grounding, provider failover", "This explains how a message becomes an AI answer."],
    ["5 Integration", "External SQL safety, CORS, browser APIs, TTS", "These connect the platform to real websites and systems."],
    ["6 Quality", "Pytest, threat modeling, observability, production configuration", "These make the platform reliable beyond a demo."],
], [1.05,2.5,3.35])
add_heading(doc, "Repository map", 2)
add_table(doc, ["Location", "Responsibility"], [
    ["universal_chatbot/backend/app/main.py", "Application factory, CORS, route registration, startup index creation, static demo and widget delivery."],
    ["app/api/v1", "HTTP endpoints: chat, auth, documents, voice, packages, administration, and project data."],
    ["app/services", "Business logic: orchestration, conversations, RAG, parsers, voice, tenants, package and external SQL access."],
    ["app/ai", "A provider abstraction with Groq primary provider and OpenAI compatible HTTP fallback provider."],
    ["app/database and application_adapters", "MongoDB client, collection selection, indexes, and application data querying."],
    ["universal_chatbot/widget/widget.js", "Dependency free browser widget: UI, storage, API calls, microphone integration, document upload, and TTS playback."],
    ["chatbot_db_data", "SQL Server schema and authorization information for the Processing Project integration."],
], [2.55,4.35])
page_break(doc)

add_heading(doc, "1 System architecture")
add_para(doc, "The platform is a single Python web service. A web page loads one JavaScript file, which creates the chatbot UI and calls the FastAPI server. FastAPI validates the request and session token, then the chat orchestrator gathers appropriate context, asks an LLM provider for a grounded answer, saves the interaction, and returns a structured JSON response. MongoDB is the platform store; an optional external SQL API is a separate controlled data source.")
add_heading(doc, "Request lifecycle", 2)
add_table(doc, ["Step", "Runtime path", "Concept to learn"], [
    ["1", "Host page loads /widget.js with website id and session token.", "Script embedding, DOM, browser storage."],
    ["2", "Widget POSTs /api/v1/chat/init or /message with Authorization Bearer token.", "HTTP, JSON, fetch, headers, REST design."],
    ["3", "FastAPI route uses Pydantic schemas and session dependencies.", "Request validation, dependency injection, status codes."],
    ["4", "Claims pin website, user and role; body identity cannot override verified claims.", "Authentication vs authorization, tenant isolation."],
    ["5", "Chat orchestrator checks greeting, human handoff, action intent, project data, RAG, then conversation history.", "Orchestration and policy ordering."],
    ["6", "Multi provider AI engine calls Groq; fallback HTTP provider is used when needed.", "Provider abstraction, retries, graceful degradation."],
    ["7", "Conversation service persists user message, reply, citations and metadata in MongoDB.", "Document data modeling and indexes."],
    ["8", "Widget renders reply, citations, optional action and optional audio controls.", "Safe rendering, UX state, error handling."],
], [.45,3.55,2.9])
add_code(doc, "Browser → widget.js → FastAPI route → token dependency → ChatOrchestrator\n        → RAG / application MongoDB / external SQL API → LLM provider → MongoDB persistence → JSON reply → widget")
add_heading(doc, "Multi tenancy", 2)
add_para(doc, "A tenant can have several websites or projects. Non admin tokens are bound to a website id. Database helper functions select the central chatbot database or a project database named project_<id>_db after validating an identifier. The intended outcome is that a visitor on one website cannot request another project’s conversation, document, or application records merely by changing a browser parameter.")
page_break(doc)

add_heading(doc, "2 Backend foundation")
add_heading(doc, "Python and the runtime", 2)
add_para(doc, "The backend targets Python 3.10 or later and is started by Uvicorn. A virtual environment keeps this project’s libraries separate from other Python work. The requirements file declares FastAPI, Uvicorn, Pydantic, PyMongo, HTTPX, Groq, PyJWT, cryptography, pytest, Edge TTS, Pillow, pypdfium2, and NumPy.")
add_code(doc, "venv\\Scripts\\python -m uvicorn universal_chatbot.backend.app.main:app --host 127.0.0.1 --port 8080 --reload")
add_heading(doc, "FastAPI", 2)
add_para(doc, "FastAPI maps HTTP methods and paths to Python functions. main.py creates the app, adds CORS middleware, and includes each versioned router under /api/v1. Route modules own transport concerns: parsing a request, invoking a service, and choosing a response or HTTP error. Services should contain the reusable business rules instead of routes growing into large controllers.")
add_heading(doc, "Pydantic", 2)
add_para(doc, "Pydantic classes describe the data contract. ChatMessageRequest constrains message length and names fields such as website_id, language, conversation_id, active_document_id, and voice state. ChatMessageResponse makes the client contract explicit: reply, source, citations, handoff details, SQL metadata, and a possible UI action. Pydantic Settings loads configuration from the backend .env file and environment variables.")
add_heading(doc, "Async and HTTP clients", 2)
add_para(doc, "The API contains async endpoints where waiting for files, audio, or network responses could otherwise block the event loop. HTTPX is used for outbound integration calls. The external SQL service also keeps a shared HTTP client with connection limits and short timeouts. Learn the difference between a synchronous operation and an awaited I/O operation before mixing them in a high traffic server.")
add_heading(doc, "Configuration", 2)
add_para(doc, "ChatbotSettings centralizes host, port, model selection, timeout, document limits, MongoDB connection settings, CORS settings, encryption key and secrets. Settings must be environment specific. Never place actual API keys, MongoDB passwords, or production signing keys in code, documentation, browser JavaScript, or version control.")
page_break(doc)

add_heading(doc, "3 Frontend widget and web concepts")
add_para(doc, "The widget is plain JavaScript rather than React, Vue, or another framework. That is a deliberate integration choice: a host site adds one script tag and gets a self contained chat interface. This minimizes installation work and makes the widget usable from any HTML based site, including pages built with a framework.")
add_table(doc, ["Browser feature", "How this project uses it", "Study concept"], [
    ["DOM and events", "widget.js creates and updates controls, messages, upload controls, language selection and buttons.", "DOM selection, event delegation, accessibility."],
    ["Fetch API", "Sends JSON, form uploads, and authorization headers to API endpoints.", "Promises, response parsing, errors, AbortController."],
    ["localStorage", "Maintains user scoped widget state and avoids mixing browser users.", "Origin storage, key design, privacy and logout."],
    ["FormData", "Uploads supported documents to the document endpoint.", "multipart form data, files, server size checks."],
    ["Web Speech API", "Uses browser speech recognition when available for microphone input.", "Progressive enhancement and permission handling."],
    ["Audio element", "Plays MP3 data returned by the backend TTS endpoint.", "Blob/stream media handling and user gesture restrictions."],
], [1.3,3.1,2.5])
add_heading(doc, "Embedding and session tokens", 2)
add_code(doc, '<script src="http://localhost:8080/widget.js" data-website-id="site_demo" data-user-token="<token>" async></script>')
add_para(doc, "The widget can obtain a token from the script attribute, a token URL parameter, a global window value, or an application supplied user object. This is convenient, but production integrations should decide carefully how a token is exposed and renewed. Do not treat client supplied user_id or role as authoritative; the server correctly uses signed claims instead.")
add_heading(doc, "CORS", 2)
add_para(doc, "CORS is a browser rule that decides whether code from one origin may call another origin. The current app allows all origins, methods and headers, which is useful during development but too broad for a production chatbot handling real users. A deployment should permit only known host origins and revisit credential handling.")
page_break(doc)

add_heading(doc, "4 Data layer and database design")
add_heading(doc, "MongoDB and PyMongo", 2)
add_para(doc, "MongoDB stores JSON like documents in collections. PyMongo is the official Python driver used here. The central chatbot_platform_db holds tenant, website, conversation, message, document, chunk, connection, user and analytics data. A per project database pattern provides additional separation for project scoped collections.")
add_table(doc, ["Collection area", "Typical purpose", "Why an index matters"], [
    ["tenants and websites", "Configuration and project metadata.", "Find project configuration without scanning all tenants."],
    ["conversations and messages", "Conversation metadata and individual turns.", "Fetch a user’s history in date order."],
    ["user_documents and document_chunks", "Uploaded file metadata and searchable chunks.", "Retrieve by source, conversation and website."],
    ["app_connections", "Configured MongoDB or external SQL integration metadata.", "Find the active connection for one website."],
    ["support_handoffs and analytics_events", "Operational traces and escalation records.", "Support reporting and incident investigation."],
], [1.7,2.9,2.3])
add_para(doc, "The app calls ensure_indexes during its FastAPI lifespan startup. An index is an additional data structure that speeds queries at the cost of disk, memory and write work. Design indexes from real filters and sort orders; adding indexes everywhere is not a performance strategy.")
add_heading(doc, "Conversation persistence", 2)
add_para(doc, "conversation_service.py creates or resumes a conversation and writes user and assistant messages. The orchestrator asks for a limited recent history, then sends that history to the LLM as conversation context. This is short term conversational memory, not long term semantic recall. It is important to cap history so prompts remain bounded in cost and latency.")
add_heading(doc, "Schema and validation", 2)
add_para(doc, "MongoDB’s flexible documents are helpful for evolving a platform, but they shift responsibility to application validation and carefully chosen indexes. Pydantic validates API inputs. Database records should still be treated as untrusted at system boundaries and scoped by website, tenant, conversation, and user as appropriate.")
page_break(doc)

add_heading(doc, "5 Identity security and access control")
add_para(doc, "The security model has a useful core rule: identity and scope come from a verified signed token, not from browser request fields. A host application mints an HS256 JWT containing tenant_id, website_id, user_id, role, and expiration. The request dependency accepts Authorization Bearer or X-Chatbot-Token, verifies signature and expiration, normalizes the role, and returns SessionClaims.")
add_table(doc, ["Control", "Implementation", "Threat reduced"], [
    ["Signed session token", "HS256 JWT created and verified in core/security.py and session_auth.py.", "Users cannot simply invent a user id or role."],
    ["Website enforcement", "Non admins are pinned to website_id in the verified claims.", "Cross project data access by parameter tampering."],
    ["Admin requirement", "Admin only dependencies reject other roles.", "Privilege escalation to administration endpoints."],
    ["Secret encryption", "AES 256 GCM encrypts stored integration secrets using a platform key.", "Database exposure of plaintext connection credentials."],
    ["External SQL allowlists", "Read only validation plus role table permissions and user row scoping.", "Dangerous write queries and broad data access."],
], [1.4,3.25,2.25])
add_heading(doc, "JWT anatomy", 2)
add_code(doc, "base64url(header).base64url(payload).signature\nHeader: algorithm HS256  |  Payload: subject claims and exp  |  Signature: integrity check")
add_para(doc, "A JWT is signed, not encrypted by default. Anyone who possesses it can often read its payload, so never put passwords or sensitive private data inside it. A signature proves that someone with the secret produced the claims; it does not replace server side authorization checks on every sensitive request.")
add_heading(doc, "Security improvements to study and plan", 2)
add_bullet(doc, "Replace development default secrets and example connection values with environment supplied production secrets before deployment.")
add_bullet(doc, "Restrict CHATBOT_ALLOWED_ORIGINS to approved websites in production instead of allowing every origin.")
add_bullet(doc, "Add rate limiting, audit logging, upload malware scanning, content limits, and security monitoring according to the deployment risk.")
add_bullet(doc, "Treat LLM generated SQL and document content as untrusted inputs even after validation; use a read only database credential with least privilege.")
page_break(doc)

add_heading(doc, "6 AI providers prompts and grounded chat")
add_para(doc, "The AI package uses an adapter pattern. BaseLLMProvider defines the interface. GroqChatbotProvider implements the primary model call and handles API errors, timeouts, retries and key rotation. FallbackHTTPProvider calls an OpenAI compatible HTTP endpoint such as OpenRouter. MultiProviderAIEngine owns provider selection so the orchestrator does not need vendor specific code.")
add_heading(doc, "Why provider abstraction matters", 2)
add_table(doc, ["Without abstraction", "With the current abstraction"], [["Chat logic imports one vendor SDK, spreads vendor request formats through the app, and becomes hard to test or change.", "Chat logic asks one engine for a completion. Providers translate that request and failures can move to a fallback without changing orchestration rules."]], [3.45,3.45])
add_heading(doc, "Prompt construction", 2)
add_para(doc, "ChatOrchestrator builds a language specific system prompt. The English prompt requests concise, professional replies grounded in verified records or document content. The Tamil prompt carries tone and language guidance. Retrieved context blocks are appended as verified knowledge. Conversation history is sent as messages. This separation matters: system instructions state policy, retrieved context supplies facts, user input asks for a task, and the provider generates the response.")
add_heading(doc, "Routing before generation", 2)
add_para(doc, "The orchestration code detects pure greetings, Tamil or Tanglish text, human support keywords, and a small set of website action intents such as showing a report or opening upload. It then gathers project data, RAG chunks and history as needed. Each decision is deterministic Python logic, not an LLM guess. This is good for predictable supported actions; an LLM tool calling design would be the next step for a broader action surface.")
add_heading(doc, "Grounding and hallucination", 2)
add_para(doc, "Grounding means attaching relevant trusted information to a model request and instructing the model to answer from it. It reduces unsupported answers but is not a guarantee. The app returns citations in the response model. A robust system should test citation relevance, refuse when evidence is weak, limit sensitive data in prompts, and evaluate answers against known question sets.")
page_break(doc)

add_heading(doc, "7 RAG document question and answer")
add_para(doc, "RAG means Retrieval Augmented Generation. Rather than training the model on every uploaded file, the service extracts text, breaks it into chunks, retrieves potentially relevant chunks at question time, supplies them to the LLM, and asks the LLM to answer. This keeps knowledge separate from model weights and lets users update documents without retraining.")
add_heading(doc, "Current pipeline in this repository", 2)
add_table(doc, ["Stage", "Current implementation", "What to understand"], [
    ["Ingest", "Document upload route checks ownership/scope and calls RAGService.", "File validation and authorization."],
    ["Extract", "document_parser reads PDF, DOCX, PPTX, XLSX, CSV and text; it can use OCR paths for image content.", "Text extraction is imperfect; retain source metadata."],
    ["Chunk", "chunk_text divides extracted content into overlapping pieces.", "Chunk size and overlap trade recall, context cost and answer coherence."],
    ["Store", "Metadata and chunk documents are written to MongoDB.", "Store website, user, conversation, source and chunk index with every chunk."],
    ["Retrieve", "_tokenize and _compute_relevance_score compare query tokens with each candidate chunk.", "This is lexical retrieval: it rewards word overlap."],
    ["Rank", "Knowledge chunks rank by score; user document chunks are returned in page/chunk order up to 30.", "Ranking policy changes answer quality and cost."],
    ["Generate", "Selected chunk text becomes context in the system prompt and citations are returned.", "Evidence should be traceable to a source/page/chunk."],
], [1.0,3.55,2.35])
add_heading(doc, "Lexical RAG versus vector RAG", 2)
add_table(doc, ["Current lexical approach", "Future embedding/vector approach"], [["Splits text into terms and scores overlap. It is transparent, cheap and works well when the same words appear in question and source. It can miss synonyms and conceptual matches.", "Creates numerical embeddings for chunks and queries, then retrieves by vector similarity. It often improves semantic matches but needs an embedding model, vector index, evaluation, metadata filters and operating cost." ]], [3.45,3.45])
add_para(doc, "Do not describe the existing code as vector search. MongoDB’s documentation includes Vector Search as a possible future direction, but the RAG service presently imports math and uses token overlap scoring rather than embeddings or a vector database.")
add_heading(doc, "RAG quality checklist", 2)
add_bullet(doc, "Evaluate retrieval separately from answer generation: did the correct chunk enter the prompt?")
add_bullet(doc, "Preserve document identity, page and chunk index to make citations useful.")
add_bullet(doc, "Test difficult cases: scans, tables, Tamil text, synonyms, multi page invoices, empty files, duplicate uploads and unsupported formats.")
add_bullet(doc, "Add semantic search only after collecting test questions and deciding filters, privacy rules, latency budget and evaluation metrics.")
page_break(doc)

add_heading(doc, "8 External SQL and application data")
add_para(doc, "The platform supports two different structured data routes. The MongoDB application adapter queries approved project collections. The external SQL service turns a natural language request into a single guarded T SQL SELECT query, sends it to a project owned API endpoint, and gives returned rows to the LLM for a natural language answer. The chatbot should not connect directly to an unknown customer database with broad credentials.")
add_heading(doc, "External SQL safety pipeline", 2)
add_table(doc, ["Gate", "Rule enforced in code"], [
    ["Connection configuration", "Per website connection stores endpoint, schema, dialect, user id column and role table permissions."],
    ["LLM generation", "Prompt demands only raw SQL and uses schema plus role instructions; SQL Server mode says TOP 50 rather than LIMIT."],
    ["Read only validation", "Rejects empty input, comments, multiple statements and statements not starting with SELECT or WITH."],
    ["Table access", "Extracts referenced tables and checks role specific allowlists. Admin only table names are blocked for non admins."],
    ["Row access", "User and guest queries touching user scoped tables require a filter matching verified user_id."],
    ["Execution", "Only validated SQL is POSTed to the configured project API with verified user and role context."],
], [2.0,4.9])
add_heading(doc, "The Processing Project schema", 2)
add_para(doc, "The supplied my_processing_project_rag_schema.md documents a Microsoft SQL Server database with 40 tables. It provides safe read only rules, sensitive column exclusions, joins for inventory, dispatch, sales, finishing, stock checks, ledgers, vouchers and HR, plus T SQL specifics. This schema is knowledge for SQL generation and review; it is not automatically proof that every query is safe. Database permissions must independently enforce least privilege.")
add_code(doc, "Example safe intent: SELECT TOP (50) ... FROM salemas_table ...\nNever allow: INSERT, UPDATE, DELETE, DROP, ALTER, EXEC, comments, or multiple statements")
add_heading(doc, "SQL concepts to master", 2)
add_bullet(doc, "SELECT, WHERE, JOIN, GROUP BY, ORDER BY, TOP, parameters and query plans.")
add_bullet(doc, "Primary and foreign key relationships, especially header line transaction design such as salemas_table and saletrn_table.")
add_bullet(doc, "RBAC, row level filtering, allowlists and separate read only service credentials.")
add_bullet(doc, "T SQL syntax differences: TOP (N), GETDATE, DATEADD and OFFSET FETCH instead of MySQL or PostgreSQL syntax.")
page_break(doc)

add_heading(doc, "9 Voice multilingual support and human handoff")
add_heading(doc, "Input voice and output voice", 2)
add_para(doc, "Voice is split across the browser and backend. The browser uses the Web Speech API recognition feature when the browser provides it; its support varies, so the widget must handle absence and permission denial gracefully. The server uses edge tts to synthesize text into streamed MP3 audio. voice_service sanitizes formatting and splits speech into manageable sentences. Voice routes offer GET and POST text to speech plus a voice list for Tamil and English neural voices.")
add_heading(doc, "Multilingual behavior", 2)
add_para(doc, "The orchestrator detects Tamil Unicode characters directly. It also checks a small Tanglish word list and retains the selected language otherwise. Language detection selects a Tamil appropriate system prompt and response normalization. This is practical rule based language identification, not a general statistical language detector; expand and test it against real user messages if language breadth increases.")
add_heading(doc, "Human handoff", 2)
add_para(doc, "Human support keywords trigger a handoff path with Tawk.to configuration returned to the client when present. The system records the support handoff. A handoff is part of conversation design, not merely an error route: it needs clear user messaging, context transfer, availability expectations, privacy handling and support team ownership.")
add_heading(doc, "Practical voice quality concerns", 2)
add_bullet(doc, "Do not send raw Markdown, URLs, table punctuation or code to the voice engine without cleanup.")
add_bullet(doc, "Consider audio caching, but scope and expire it so one user cannot replay another user’s private answer.")
add_bullet(doc, "Test Tamil script, Tanglish, names, amounts, dates and long lists with real target voices.")
page_break(doc)

add_heading(doc, "10 Tests development and operations")
add_heading(doc, "Tests already present", 2)
add_para(doc, "The backend test suite covers authentication, admin and chat endpoints, RAG and adapter behavior, package behavior, user isolation and voice behavior. Run it with PYTHONPATH set so Python resolves the universal_chatbot package from the repository root.")
add_code(doc, "set PYTHONPATH=.\nvenv\\Scripts\\python -m pytest universal_chatbot\\backend\\tests -q")
add_heading(doc, "What a good chatbot test strategy adds", 2)
add_table(doc, ["Layer", "Examples"], [
    ["Unit", "Token validation, SQL rejection, chunking, relevance scoring, language and action detection."],
    ["Integration", "Route plus dependency plus MongoDB behavior; upload then ask a question; scope violation returns 403."],
    ["Contract", "Widget request and response shape remains compatible with API schemas."],
    ["Security", "Expired token, wrong website, non admin admin route, SQL injection strings, large/malformed upload."],
    ["LLM evaluation", "Known questions, expected source chunks, refusal scenarios, citations and multilingual cases."],
    ["Operational", "Health check, timeouts, provider failure, MongoDB unavailable, external API slow or invalid response."],
], [1.45,5.45])
add_heading(doc, "Production readiness", 2)
add_para(doc, "For production, run behind TLS and a reverse proxy, set environment specific configuration, replace permissive CORS, provision a controlled MongoDB deployment, use secure secret storage, monitor error rates and latency, set provider budgets, back up data, define retention rules, and perform regular dependency updates. The /health endpoint already gives a small operational starting point by reporting service state, MongoDB status, configured AI key count, and fallback provider.")
add_heading(doc, "Design patterns used", 2)
add_table(doc, ["Pattern", "Where it appears", "Benefit"], [
    ["Layered architecture", "Routes → services → database/provider adapters.", "Separates HTTP, business rules and infrastructure."],
    ["Adapter", "LLM providers and MongoDB application adapter.", "Infrastructure can vary behind a stable interface."],
    ["Strategy/fallback", "MultiProviderAIEngine chooses providers.", "Supports resilience and vendor flexibility."],
    ["Dependency injection", "FastAPI session claim dependencies.", "Keeps authentication enforcement consistent and testable."],
    ["Repository/service style", "Collection helpers and service modules.", "Centralizes data access and domain behavior."],
], [1.45,3.05,2.4])
page_break(doc)

add_heading(doc, "11 Source guided code reading plan")
add_para(doc, "The fastest way to learn this platform is to follow one real request. Open the files in this order and take notes on inputs, outputs, data reads, security checks and failure cases.")
add_table(doc, ["Day", "Read and trace", "Exercise"], [
    ["1", "README.md, universal_chatbot/README.md, requirements.txt, run_chatbot.bat, app/main.py.", "Start the server, visit /docs and identify every route group."],
    ["2", "schemas/chat_schema.py, api/v1/chat_routes.py, core/session_auth.py.", "Trace a message from JSON request to validated SessionClaims."],
    ["3", "services/chat_orchestrator.py and conversation_service.py.", "Draw the decision tree for greeting, handoff, RAG and reply persistence."],
    ["4", "services/rag_service.py and document_parser.py.", "Upload a small text file; inspect its chunks and explain the current score."],
    ["5", "database/mongodb.py, collections.py, indexes.py, application_adapters/mongodb_adapter.py.", "List each MongoDB collection and the filters that protect it."],
    ["6", "ai/provider_base.py, groq_provider.py, fallback_provider.py, multi_provider.py.", "Simulate a provider failure in a test and verify fallback behavior."],
    ["7", "services/external_sql_service.py and chatbot_db_data schema guide.", "Write safe T SQL for a permitted business question and state every guard."],
    ["8", "widget/widget.js and voice_service.py.", "Trace send, microphone, document upload, response render and TTS playback."],
    ["9", "tests directory.", "Add a test for one bug or security edge case you found during reading."],
], [.55,3.65,2.7])
add_heading(doc, "High value improvements to build after learning", 2)
add_bullet(doc, "Add pagination and server side rate limiting to operational APIs.")
add_bullet(doc, "Create a retrieval evaluation dataset and move to embedding plus metadata filtered vector retrieval only if measurements justify it.")
add_bullet(doc, "Add structured logging with correlation ids from widget request through provider and database operations.")
add_bullet(doc, "Turn broad CORS and development defaults into environment specific production policy.")
add_bullet(doc, "Create an explicit prompt injection policy and tests for documents that try to override system instructions.")
page_break(doc)

add_heading(doc, "12 Curated learning sources")
add_para(doc, "These are primary or official sources selected for the technologies actually present in this repository. Work through the first source in each row before using tutorial videos; it will give you stable terminology and correct API behavior.")
sources = [
    ("Python", "Python Tutorial", "Language basics, modules, virtual environments and standard library.", "https://docs.python.org/3/tutorial/"),
    ("FastAPI", "FastAPI Learn", "Routes, validation, dependencies, security, async and deployment.", "https://fastapi.tiangolo.com/learn/"),
    ("Pydantic", "Pydantic Documentation", "Models, fields, validators, JSON Schema and settings management.", "https://docs.pydantic.dev/latest/"),
    ("Uvicorn and ASGI", "Uvicorn Documentation", "ASGI server behavior and deployment options.", "https://www.uvicorn.org/"),
    ("MongoDB and PyMongo", "PyMongo Driver Docs", "Connections, CRUD, aggregation and indexes from Python.", "https://www.mongodb.com/docs/languages/python/pymongo-driver/current/"),
    ("MongoDB modeling", "MongoDB Data Modeling", "Document modeling based on application access patterns.", "https://www.mongodb.com/docs/manual/data-modeling/"),
    ("JWT", "RFC 7519", "The standard token format used by the session mechanism.", "https://www.rfc-editor.org/rfc/rfc7519"),
    ("Authorization", "OWASP Authorization Cheat Sheet", "Least privilege, deny by default, per request checks and tests.", "https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html"),
    ("Cryptography", "cryptography Documentation", "AEAD and safe use of Python cryptographic primitives.", "https://cryptography.io/en/latest/"),
    ("HTTPX", "HTTPX Documentation", "Timeouts, clients, async requests and connection pooling.", "https://www.python-httpx.org/"),
    ("Web platform", "MDN Web Docs", "JavaScript, Fetch, DOM, storage, files and browser behavior.", "https://developer.mozilla.org/en-US/docs/Web"),
    ("Browser speech", "MDN Web Speech API", "Speech recognition and synthesis concepts and browser support.", "https://developer.mozilla.org/en-US/docs/Web/API/Web_Speech_API"),
    ("Text to speech", "Microsoft Speech Text to Speech", "Neural voice and speech synthesis fundamentals.", "https://learn.microsoft.com/en-us/azure/ai-services/speech-service/text-to-speech"),
    ("RAG", "OpenAI Retrieval Guide", "Retrieval concepts, files and practical retrieval system design.", "https://developers.openai.com/api/docs/guides/retrieval"),
    ("SQL Server", "Microsoft Transact SQL Reference", "T SQL syntax, functions and SQL Server specific behavior.", "https://learn.microsoft.com/en-us/sql/t-sql/language-reference?view=sql-server-ver17"),
    ("Testing", "pytest Documentation", "Fixtures, parametrization, assertions and test organization.", "https://docs.pytest.org/en/stable/"),
    ("Groq", "Groq API Documentation", "Chat completion API and provider concepts used by the primary LLM adapter.", "https://console.groq.com/docs/overview"),
]
table = doc.add_table(rows=1, cols=4); table.style = "Table Grid"; table.autofit = False; table.alignment = WD_TABLE_ALIGNMENT.CENTER
for i, h in enumerate(["Topic", "Source", "Use it for", "Link"]):
    c=table.rows[0].cells[i]; c.text=""; shade(c,NAVY); set_cell_margins(c); r=c.paragraphs[0].add_run(h); set_font(r,8.8,bold=True,color="FFFFFF")
set_repeat_table_header(table.rows[0])
widths=[1.1,1.55,2.75,1.5]
for idx, (topic, name, usage, url) in enumerate(sources):
    cells=table.add_row().cells
    vals=[topic,name,usage,"Open source"]
    for i,val in enumerate(vals):
        c=cells[i]; c.text=""; set_cell_margins(c,80,90,80,90); c.width=Inches(widths[i]); c.vertical_alignment=WD_CELL_VERTICAL_ALIGNMENT.CENTER
        if idx %2: shade(c,PALE)
        p=c.paragraphs[0]; p.paragraph_format.space_after=Pt(0)
        if i==3: add_hyperlink(p,val,url)
        else:
            r=p.add_run(val); set_font(r,8.1,color="202020")

add_heading(doc, "Final mental model", 2)
add_para(doc, "A chatbot is not one model call. In this project it is a carefully ordered system: web UI + authenticated API + tenant scoped data + deterministic policy checks + retrieval or application data + LLM generation + citations + persistence + voice and human support options. Learn each boundary independently, then trace the complete request. That is how the architecture becomes clear rather than mysterious.")

doc.save(OUT)
print(OUT)
