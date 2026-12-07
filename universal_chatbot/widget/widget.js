(function () {
  "use strict";

  // Find host script tag and extract parameters (supports URL query params e.g. ?id=xyz or data attributes)
  const currentScript = document.currentScript || document.querySelector("script[src*='widget.js'], script[data-website-id], script[data-project-id]");
  let scriptUrlParams = null;
  try {
    if (currentScript && currentScript.src) {
      scriptUrlParams = new URL(currentScript.src, window.location.href).searchParams;
    }
  } catch (_) {}
  const urlParams = new URLSearchParams(window.location.search);

    const websiteNameAttr = (
    (scriptUrlParams && (scriptUrlParams.get("website_name") || scriptUrlParams.get("project_name") || scriptUrlParams.get("name"))) ||
    (currentScript && currentScript.getAttribute ? (currentScript.getAttribute("data-website-name") || currentScript.getAttribute("data-project-name")) : null) ||
    null
  );
  const autoSlugFromName = websiteNameAttr
    ? String(websiteNameAttr).trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "")
    : null;

  function deriveAutoProjectId() {
    const host = (window.location.hostname || "").toLowerCase();
    const port = window.location.port ? `_${window.location.port}` : "";
    const isLocal = !host || /^(localhost|127\.0\.0\.1|0\.0\.0\.0)$/i.test(host);
    const originKey = "chatbot_auto_project_id_" + (host.replace(/[^a-z0-9]+/g, "_") || "local") + port;

    try {
      const cached = localStorage.getItem(originKey);
      if (cached) return cached;
    } catch (_) {}

    let derived = null;
    if (!isLocal) {
      derived = host.replace(/^www\./, "").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
    } else {
      const rawTitle = (document.title || "").trim();
      const genericTitles = /^(document|react app|vite app|vite \+ react|next\.js|angular|app|index|home)$/i;
      if (rawTitle && !genericTitles.test(rawTitle)) {
        const titleSlug = rawTitle.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 32).replace(/_+$/g, "");
        if (titleSlug.length >= 3) {
          derived = titleSlug;
        }
      }
      if (!derived) {
        derived = `project_${(host || "localhost").replace(/[^a-z0-9]+/g, "_")}${port}`;
      }
    }

    try { localStorage.setItem(originKey, derived); } catch (_) {}
    return derived;
  }

  let websiteId = (
    (scriptUrlParams && (scriptUrlParams.get("project_id") || scriptUrlParams.get("website_id") || scriptUrlParams.get("id"))) ||
    (currentScript && currentScript.getAttribute ? (currentScript.getAttribute("data-project-id") || currentScript.getAttribute("data-website-id")) : null) ||
    autoSlugFromName ||
    deriveAutoProjectId()
  );
  let candidateRole = (
    (scriptUrlParams && scriptUrlParams.get("role")) ||
    (currentScript && currentScript.getAttribute ? currentScript.getAttribute("data-role") : null) ||
    "user"
  ).toLowerCase();
  let candidateId = (
    (scriptUrlParams && (scriptUrlParams.get("user_id") || scriptUrlParams.get("candidate_id"))) ||
    (currentScript && currentScript.getAttribute ? (currentScript.getAttribute("data-user-id") || currentScript.getAttribute("data-candidate-id")) : null) ||
    urlParams.get("user_id") ||
    urlParams.get("candidate_id") ||
    null
  );
  let packageId = (
    (scriptUrlParams && (scriptUrlParams.get("package_id") || scriptUrlParams.get("package"))) ||
    (currentScript && currentScript.getAttribute ? (currentScript.getAttribute("data-package-id") || currentScript.getAttribute("data-package")) : null) ||
    urlParams.get("package_id") ||
    urlParams.get("package") ||
    null
  );
  const apiBase = currentScript && currentScript.src ? (new URL(currentScript.src, window.location.href)).origin : window.location.origin;

  // Signed session token minted by the host backend (never derived from body params)
  let sessionToken = (function () {
    const fromAttr = currentScript && currentScript.getAttribute
      ? (currentScript.getAttribute("data-user-token") || currentScript.getAttribute("data-session-token"))
      : null;
    const fromQuery = urlParams.get("token") || (scriptUrlParams && scriptUrlParams.get("token"));
    return fromAttr || fromQuery || window.__CHATBOT_SESSION_TOKEN__ ||
      (window.__CHATBOT_USER__ && (window.__CHATBOT_USER__.session_token || window.__CHATBOT_USER__.chat_token)) || null;
  })();

  function authHeaders(extra) {
    const headers = Object.assign({}, extra || {});
    if (sessionToken) headers.Authorization = "Bearer " + sessionToken;
    return headers;
  }

  function refreshSessionTokenFromGlobals() {
    const hostToken = (window.__CHATBOT_USER__ && (window.__CHATBOT_USER__.session_token || window.__CHATBOT_USER__.chat_token)) ||
      window.__CHATBOT_SESSION_TOKEN__;
    if (hostToken) sessionToken = String(hostToken);
  }

  let autoTokenPromise = null;
  function ensureSessionToken() {
    refreshSessionTokenFromGlobals();
    if (sessionToken) return Promise.resolve(sessionToken);
    if (autoTokenPromise) return autoTokenPromise;

    autoTokenPromise = fetch(`${apiBase}/api/v1/auth/demo-session`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        website_id: websiteId || "site_demo",
        user_id: candidateId || "guest_1",
        role: candidateRole || "user",
        tenant_id: "ten_default",
      }),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && data.token) {
          sessionToken = String(data.token);
        }
        return sessionToken;
      })
      .catch(() => null)
      .finally(() => {
        autoTokenPromise = null;
      });

    return autoTokenPromise;
  }

  let candidateName = null;
  let candidateEmail = null;
  let customPackageQuestions = null;
  let activeLang = "en";

  function getStorageKeys(uid) {
    const cleanPid = String(websiteId || "site_demo").trim().replace(/[^\w-]/g, "_");
    const cleanUid = uid ? String(uid).trim().replace(/[^\w-]/g, "_") : "guest";
    return {
      sessKey: `chat_sess_${cleanPid}_${cleanUid}`,
      convKey: `chat_conv_${cleanPid}_${cleanUid}`,
      lastUserKey: `chat_last_user_${cleanPid}`,
    };
  }

  let storageKeys = getStorageKeys(candidateId);
  let activeSessionId = null;
  try { activeSessionId = localStorage.getItem(storageKeys.sessKey); } catch (_) {}
  if (!activeSessionId) {
    activeSessionId = "sess_" + Math.random().toString(36).substring(2, 10);
    try { localStorage.setItem(storageKeys.sessKey, activeSessionId); } catch (_) {}
  }
  let activeConvId = null;
  let welcomeSpoken = false;
  let widgetConfig = {
    bot_name: "AI Assistant",
    primary_color: "#2563eb",
    welcome_message_en: "Hello! How can I assist you today?",
    welcome_message_ta: "வணக்கம்! சொல்லுங்க, உங்களுக்கு நான் எப்படி உதவலாம்?",
    available_languages: ["en", "ta"],
    allow_file_uploads: true,
    allow_voice_input: true,
    allow_speech_output: true,
    enable_tawk_to: false,
    tawk_to_property_id: null,
  };

  // Host container
  const hostDiv = document.createElement("div");
  hostDiv.id = "universal-ai-chatbot-root";
  document.body.appendChild(hostDiv);

  // Shadow DOM for complete CSS isolation
  const shadow = hostDiv.attachShadow({ mode: "open" });

  const styles = `
    :host { --cb-primary: ${widgetConfig.primary_color}; --cb-secondary: ${widgetConfig.secondary_color || "#1d4ed8"}; }
    * { box-sizing: border-box; margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; }
    .chat-btn { position: fixed; bottom: 24px; right: 24px; width: 60px; height: 60px; border-radius: 50%; background: linear-gradient(135deg, var(--cb-primary), var(--cb-secondary)); color: #fff; border: 2px solid rgba(255,255,255,0.35); cursor: grab; box-shadow: 0 12px 30px -6px rgba(15, 23, 42, 0.35), 0 0 0 4px rgba(255,255,255,0.22); display: flex; align-items: center; justify-content: center; z-index: 999999; transition: transform 0.22s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.22s ease; }
    .chat-btn:hover { transform: translateY(-2px) scale(1.06); box-shadow: 0 16px 36px -6px rgba(15, 23, 42, 0.42), 0 0 0 6px rgba(255,255,255,0.28); }
    .chat-btn:active { cursor: grabbing; transform: scale(0.97); }
    .chat-btn svg { width: 28px; height: 28px; fill: currentColor; }
    .chat-window { position: fixed; bottom: 96px; right: 24px; width: 410px; height: 605px; max-width: calc(100vw - 24px); max-height: calc(100vh - 48px); background: #ffffff; border-radius: 20px; box-shadow: 0 24px 64px -12px rgba(15, 23, 42, 0.28), 0 0 0 1px rgba(15, 23, 42, 0.06); display: none; flex-direction: column; overflow: hidden; z-index: 999999; }
    .chat-window.open { display: flex; animation: chatPopIn 0.22s cubic-bezier(0.16, 1, 0.3, 1); }
    @keyframes chatPopIn { from { opacity: 0; transform: translateY(12px) scale(0.97); } to { opacity: 1; transform: translateY(0) scale(1); } }
    .chat-header { background: linear-gradient(135deg, var(--cb-primary), var(--cb-secondary)); color: #fff; padding: 14px 16px; display: flex; align-items: center; justify-content: space-between; gap: 8px; cursor: grab; user-select: none; box-shadow: inset 0 -1px 0 rgba(255,255,255,0.14), 0 4px 14px rgba(15, 23, 42, 0.12); }
    .chat-header:active { cursor: grabbing; }
    .chat-title-wrap { display: flex; align-items: center; gap: 8px; min-width: 0; }
    .drag-grip { opacity: 0.65; font-size: 13px; letter-spacing: -1px; line-height: 1; }
    .chat-title { font-weight: 600; font-size: 15px; letter-spacing: -0.01em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .online-dot { width: 8px; height: 8px; border-radius: 50%; background: #4ade80; box-shadow: 0 0 0 3px rgba(74, 222, 128, 0.28); flex-shrink: 0; }
    .header-btn { background: rgba(255,255,255,0.14); backdrop-filter: blur(8px); border: 1px solid rgba(255,255,255,0.24); color: #fff; border-radius: 99px; padding: 5px 10px; font-size: 11px; cursor: pointer; display: inline-flex; align-items: center; gap: 4px; transition: all 0.16s ease; font-weight: 500; }
    .header-btn:hover { background: rgba(255,255,255,0.26); transform: translateY(-0.5px); }
    .header-close-btn { background: rgba(255,255,255,0.14); backdrop-filter: blur(8px); border: 1px solid rgba(255,255,255,0.24); color: #fff; border-radius: 50%; width: 28px; height: 28px; font-size: 13px; line-height: 1; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; transition: background 0.16s, transform 0.16s; flex-shrink: 0; }
    .header-close-btn:hover { background: rgba(239, 68, 68, 0.85); border-color: rgba(239, 68, 68, 0.9); transform: scale(1.06); }
    .header-btn.active { background: #16a34a !important; border-color: #22c55e !important; color: #fff !important; font-weight: 700; box-shadow: 0 0 10px rgba(34, 197, 94, 0.5); }
    .header-btn.muted { background: rgba(239, 68, 68, 0.28) !important; border-color: rgba(239, 68, 68, 0.55) !important; color: #fee2e2 !important; }

    .mini-waveform { display: inline-flex; align-items: center; gap: 2px; height: 12px; margin-right: 3px; }
    .mbar { width: 2.5px; height: 4px; background: currentColor; border-radius: 2px; animation: miniWave 0.7s infinite alternate ease-in-out; }
    .mbar:nth-child(1) { animation-delay: 0.0s; }
    .mbar:nth-child(2) { animation-delay: 0.2s; }
    .mbar:nth-child(3) { animation-delay: 0.4s; }
    @keyframes miniWave { 0% { height: 3px; } 100% { height: 11px; } }

    .lang-select { background: rgba(255,255,255,0.2); color: #fff; border: 1px solid rgba(255,255,255,0.4); border-radius: 6px; padding: 4px 8px; font-size: 12px; cursor: pointer; outline: none; }
    .lang-select option { color: #111; }
    .chat-messages { flex: 1; padding: 16px; overflow-y: auto; display: flex; flex-direction: column; gap: 12px; background: linear-gradient(180deg, #f8fafc 0%, #f1f5f9 100%); scrollbar-width: thin; }
    .chat-messages::-webkit-scrollbar { width: 5px; }
    .chat-messages::-webkit-scrollbar-thumb { background: #cbd5e1; border-radius: 99px; }
    .msg-group { display: flex; flex-direction: column; max-width: 86%; position: relative; animation: msgSlideIn 0.18s ease-out; }
    @keyframes msgSlideIn { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: translateY(0); } }
    .msg-group.user { align-self: flex-end; align-items: flex-end; }
    .msg-group.bot { align-self: flex-start; align-items: flex-start; }
    .msg-group.system-note { align-self: center; align-items: center; max-width: 90%; }
    .msg { width: 100%; padding: 11px 15px; border-radius: 16px; font-size: 13.5px; line-height: 1.52; word-wrap: break-word; box-sizing: border-box; position: relative; transition: opacity 0.2s ease, transform 0.2s ease; }
    .msg.user { align-self: flex-end; background: linear-gradient(135deg, var(--cb-primary), var(--cb-secondary)); color: #fff; border-bottom-right-radius: 4px; box-shadow: 0 4px 12px rgba(15, 23, 42, 0.14); }
    .msg.bot { align-self: flex-start; background: #ffffff; color: #1e293b; border: 1px solid #e2e8f0; border-bottom-left-radius: 4px; box-shadow: 0 2px 8px rgba(15, 23, 42, 0.04); }
    .msg.bot h3, .msg.bot h4 { font-size: 13.5px; font-weight: 700; margin: 8px 0 4px 0; color: #111827; }
    .msg.bot ul { margin: 4px 0 6px 18px; }
    .msg.bot li { margin-bottom: 2px; }
    .msg-table-wrap { overflow-x: auto; margin: 6px 0; border: 1px solid #e5e7eb; border-radius: 6px; }
    .msg.bot table { width: 100%; border-collapse: collapse; font-size: 11.5px; }
    .msg.bot th, .msg.bot td { padding: 5px 7px; border-bottom: 1px solid #e5e7eb; text-align: left; white-space: nowrap; }
    .msg.bot th { background: #f3f4f6; font-weight: 600; color: #374151; }
    .msg.bot code { background: #f1f5f9; padding: 1px 5px; border-radius: 4px; font-size: 12px; color: #0f172a; }
    .msg-code-wrap { margin: 8px 0; border-radius: 10px; overflow: hidden; border: 1px solid #1e293b; background: #0f172a; box-shadow: 0 4px 12px rgba(15, 23, 42, 0.14); }
    .msg-code-bar { display: flex; align-items: center; justify-content: space-between; padding: 5px 10px; background: #1e293b; color: #94a3b8; font-size: 10.5px; font-weight: 600; letter-spacing: 0.4px; }
    .msg-code-copy { background: rgba(255,255,255,0.1); border: 1px solid rgba(255,255,255,0.2); color: #e2e8f0; border-radius: 5px; padding: 2px 8px; font-size: 10.5px; cursor: pointer; transition: all 0.15s; }
    .msg-code-copy:hover { background: #2563eb; border-color: #3b82f6; color: #fff; }
    .msg.bot pre.msg-code { background: #0f172a; color: #f8fafc; padding: 10px 12px; overflow-x: auto; font-size: 12px; line-height: 1.5; margin: 0; white-space: pre-wrap; word-break: break-word; }
    .msg.bot pre.msg-code code { background: transparent; color: inherit; padding: 0; font-size: inherit; }
    .msg.system-note { align-self: center; background: #e0f2fe; color: #0369a1; border: 1px solid #bae6fd; font-size: 12px; border-radius: 8px; max-width: 90%; text-align: center; }
    .msg-actions { display: flex; gap: 8px; margin-top: 6px; font-size: 11px; align-items: center; flex-wrap: wrap; }
    .speak-btn { background: none; border: none; cursor: pointer; color: #6b7280; display: inline-flex; align-items: center; gap: 4px; font-size: 11px; padding: 2px 6px; border-radius: 4px; transition: all 0.15s; }
    .speak-btn:hover { color: var(--cb-primary); background: #f1f5f9; }
    .speak-btn.playing { color: #ef4444; background: #fee2e2; font-weight: 600; }
    .citation-tag { background: #f8fafc; color: #475569; padding: 3px 8px; border-radius: 99px; font-size: 10.5px; display: inline-flex; align-items: center; gap: 4px; border: 1px solid #e2e8f0; }
    
    /* Sleek Action Toolbar for Edit, Delete, Copy */
    .msg-toolbar { display: flex; align-items: center; gap: 4px; margin-top: 3px; opacity: 0; transition: opacity 0.2s ease; font-size: 11px; flex-wrap: wrap; }
    .msg-group:hover .msg-toolbar, .msg-group:focus-within .msg-toolbar, .msg-group.active-toolbar .msg-toolbar { opacity: 1; }
    .msg-tool-btn { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 5px; padding: 2px 6px; font-size: 10.5px; color: #64748b; cursor: pointer; display: inline-flex; align-items: center; gap: 3px; box-shadow: 0 1px 2px rgba(0,0,0,0.03); transition: all 0.15s; }
    .msg-tool-btn:hover { background: #f1f5f9; color: #0f172a; border-color: #cbd5e1; }
    .msg-tool-btn.danger:hover { background: #fee2e2; color: #dc2626; border-color: #fca5a5; }
    
    /* Inline Message Editor */
    .msg-edit-box { width: 100%; background: #ffffff; border: 1.5px solid var(--cb-primary); border-radius: 12px; padding: 8px 10px; box-shadow: 0 4px 12px rgba(0,0,0,0.08); display: flex; flex-direction: column; gap: 6px; box-sizing: border-box; margin-top: 2px; }
    .msg-edit-textarea { width: 100%; border: none; outline: none; font-family: inherit; font-size: 13.5px; line-height: 1.4; resize: vertical; min-height: 44px; color: #1f2937; background: transparent; box-sizing: border-box; }
    .msg-edit-actions { display: flex; justify-content: flex-end; gap: 6px; }
    .msg-edit-btn { border: none; border-radius: 6px; padding: 4px 10px; font-size: 11px; cursor: pointer; font-weight: 500; transition: opacity 0.15s; }
    .msg-edit-save { background: var(--cb-primary); color: #fff; }
    .msg-edit-save:hover { opacity: 0.9; }
    .msg-edit-cancel { background: #f1f5f9; color: #475569; }
    .msg-edit-cancel:hover { background: #e2e8f0; }
    .edited-badge { font-size: 10px; opacity: 0.75; margin-left: 4px; font-style: italic; }
    .msg-fade-out { opacity: 0 !important; transform: scale(0.95) translateY(-4px) !important; transition: opacity 0.2s ease, transform 0.2s ease !important; }

    .chat-input-area { padding: 10px 12px; background: #fff; border-top: 1px solid #e2e8f0; display: flex; align-items: center; gap: 6px; box-shadow: 0 -2px 10px rgba(15, 23, 42, 0.03); }
    .chat-input { flex: 1; border: 1px solid #cbd5e1; border-radius: 22px; padding: 9px 14px; font-size: 13.5px; outline: none; transition: border-color 0.2s, box-shadow 0.2s; background: #f8fafc; }
    .chat-input:focus { border-color: var(--cb-primary); background: #fff; box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.12); }
    .action-btn { background: none; border: none; cursor: pointer; color: #64748b; display: flex; align-items: center; justify-content: center; width: 34px; height: 34px; border-radius: 50%; transition: background 0.15s, color 0.15s; }
    .action-btn:hover { background: #f1f5f9; color: #0f172a; }
    .action-btn.recording { color: #ef4444; animation: pulse 1s infinite; }
    .send-btn { background: linear-gradient(135deg, var(--cb-primary), var(--cb-secondary)); color: #fff; width: 34px; height: 34px; border-radius: 50%; border: none; cursor: pointer; display: flex; align-items: center; justify-content: center; box-shadow: 0 2px 8px rgba(15, 23, 42, 0.22); transition: transform 0.15s, box-shadow 0.15s; }
    .send-btn:hover { transform: scale(1.06); box-shadow: 0 4px 12px rgba(15, 23, 42, 0.3); }
    .support-bar { padding: 6px 12px; background: #f8fafc; border-top: 1px solid #e2e8f0; text-align: center; font-size: 11.5px; color: #64748b; }
    .support-link { color: var(--cb-primary); text-decoration: none; cursor: pointer; font-weight: 600; }
    .suggestions-container { background: #ffffff; border-top: 1px solid #e2e8f0; padding: 8px 12px; display: none; flex-direction: column; gap: 6px; }
    .suggestions-header { display: flex; align-items: center; justify-content: space-between; font-size: 11px; font-weight: 600; color: #64748b; }
    .suggestions-list { display: flex; gap: 6px; overflow-x: auto; padding: 4px 2px; scrollbar-width: thin; }
    .suggestions-list::-webkit-scrollbar { height: 4px; }
    .suggestions-list::-webkit-scrollbar-thumb { background: #cbd5e1; border-radius: 4px; }
    .sugg-chip { background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 16px; padding: 5px 11px; font-size: 11.5px; color: #1e293b; white-space: nowrap; cursor: pointer; transition: all 0.16s ease; flex-shrink: 0; box-shadow: 0 1px 2px rgba(0,0,0,0.03); }
    .sugg-chip:hover { border-color: var(--cb-primary); color: var(--cb-primary); background: #f8fafc; transform: translateY(-1px); box-shadow: 0 3px 8px rgba(15, 23, 42, 0.1); }
    @keyframes pulse { 0% { transform: scale(1); } 50% { transform: scale(1.15); } 100% { transform: scale(1); } }

    /* Past Chat History Drawer */
    .history-view {
      position: absolute;
      top: 52px;
      left: 0;
      right: 0;
      bottom: 0;
      background: #ffffff;
      z-index: 30;
      display: flex;
      flex-direction: column;
      animation: slideDown 0.2s ease-out;
    }
    @keyframes slideDown {
      from { opacity: 0; transform: translateY(-8px); }
      to { opacity: 1; transform: translateY(0); }
    }
    .history-header {
      padding: 10px 14px;
      border-bottom: 1px solid #e2e8f0;
      background: #f8fafc;
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    .history-action-btn {
      background: var(--cb-primary);
      color: #fff;
      border: none;
      border-radius: 6px;
      padding: 4px 9px;
      font-size: 11px;
      cursor: pointer;
      font-weight: 500;
      transition: opacity 0.15s;
    }
    .history-action-btn:hover { opacity: 0.9; }
    .history-close-btn {
      background: none;
      border: none;
      font-size: 14px;
      cursor: pointer;
      color: #64748b;
      padding: 3px 7px;
      border-radius: 4px;
    }
    .history-close-btn:hover { background: #e2e8f0; color: #0f172a; }
    .history-list {
      flex: 1;
      overflow-y: auto;
      padding: 10px 12px;
      display: flex;
      flex-direction: column;
      gap: 7px;
      background: #f9fafb;
    }
    .history-item {
      padding: 9px 12px;
      border: 1px solid #e2e8f0;
      border-radius: 10px;
      background: #ffffff;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: space-between;
      transition: all 0.15s ease;
      box-shadow: 0 1px 2px rgba(0,0,0,0.02);
    }
    .history-item:hover {
      border-color: var(--cb-primary);
      background: #f0f7ff;
      transform: translateX(2px);
    }
    .history-item.active {
      border-color: var(--cb-primary);
      background: #eff6ff;
      border-left: 3.5px solid var(--cb-primary);
    }
    .history-item-info {
      flex: 1;
      overflow: hidden;
      margin-right: 8px;
    }
    .history-item-title {
      font-size: 12.5px;
      color: #1e293b;
      font-weight: 600;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .history-item-meta {
      font-size: 10.5px;
      color: #64748b;
      margin-top: 3px;
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .history-item-badge {
      background: #e2e8f0;
      color: #475569;
      padding: 1px 5px;
      border-radius: 4px;
      font-size: 9.5px;
      font-weight: 500;
    }
    .history-item-del {
      background: none;
      border: none;
      color: #94a3b8;
      cursor: pointer;
      padding: 4px 6px;
      border-radius: 5px;
      font-size: 12px;
      transition: all 0.15s;
    }
    .history-item-del:hover {
      background: #fee2e2;
      color: #dc2626;
    }
    .history-empty {
      padding: 36px 16px;
      text-align: center;
      color: #64748b;
      font-size: 12.5px;
      line-height: 1.5;
    }

    @media (max-width: 520px) {
      .chat-btn {
        bottom: 16px;
        right: 16px;
        width: 54px;
        height: 54px;
      }
      .chat-window {
        left: 8px !important;
        right: 8px !important;
        bottom: 78px !important;
        top: auto !important;
        width: calc(100vw - 16px);
        height: min(78dvh, 580px);
        max-width: none;
        max-height: calc(100dvh - 90px);
        border-radius: 16px;
      }
      .chat-header {
        padding: 11px 12px;
      }
      .drag-grip {
        display: none;
      }
      .chat-title {
        font-size: 14px;
      }
      .header-btn {
        padding: 4px 8px;
        font-size: 10.5px;
      }
      .chat-messages {
        padding: 12px;
      }
      .msg-group {
        max-width: 92%;
      }
      .chat-input {
        font-size: 16px;
        padding: 8px 12px;
      }
    }
  `;

  const template = `
    <style>${styles}</style>
    <button class="chat-btn" id="toggleBtn" aria-label="Open chat">
      <svg viewBox="0 0 24 24"><path d="M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm0 14H6l-2 2V4h16v12z"/></svg>
    </button>
    <div class="chat-window" id="chatWin">
      <div class="chat-header">
        <div class="chat-title-wrap">
          <span class="drag-grip" title="Drag to move">⋮⋮</span>
          <span class="online-dot" title="Online"></span>
          <span class="chat-title" id="botHeader">${widgetConfig.bot_name || "AI Assistant"}</span>
        </div>
        <div style="display: flex; align-items: center; gap: 5px;">
          <button class="header-btn" id="muteBtn" title="Mute or Unmute voice audio" aria-label="Toggle voice audio" style="padding: 5px 7px;">
            <span id="muteIcon" style="font-size: 13px; line-height: 1;">🔇</span>
          </button>
          <button class="header-btn" id="historyBtn" title="View Past Chat History" aria-label="View Past Chat History" style="display: none; padding: 5px 7px;">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
          </button>
          <button class="header-btn" id="newChatBtn" title="Start New Conversation">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path stroke-linecap="round" stroke-linejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"/></svg>
            <span>New Chat</span>
          </button>
          <button class="header-close-btn" id="closeChatBtn" title="Close chat" aria-label="Close chat">✕</button>
        </div>
      </div>
      <div class="history-view" id="historyView" style="display: none;">
        <div class="history-header">
          <div style="display: flex; align-items: center; gap: 6px; font-weight: 600; font-size: 13px; color: #1e293b;">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
            <span id="historyTitle">Past Conversations</span>
          </div>
          <div style="display: flex; align-items: center; gap: 6px;">
            <button class="history-action-btn" id="historyNewChatBtn" title="Start fresh conversation">
              + New Chat
            </button>
            <button class="history-close-btn" id="closeHistoryBtn" title="Close history">
              ✕
            </button>
          </div>
        </div>
        <div class="history-list" id="historyList"></div>
      </div>
      <div class="chat-messages" id="msgList"></div>
      <div class="suggestions-container" id="suggBox">
        <div class="suggestions-header">
          <span id="suggTitle">💡 Suggested Questions</span>
        </div>
        <div class="suggestions-list" id="suggList"></div>
      </div>
      <div class="chat-input-area">
        <input type="file" id="filePicker" style="display:none" accept=".pdf,.docx,.xlsx,.pptx,.txt,.csv,.json,.md,.xml,.html,.log,.png,.jpg,.jpeg,.webp,.tiff,.bmp" />
        <button class="action-btn" id="attachBtn" title="Attach any file (PDF, Word, Excel, PowerPoint, Image, TXT, CSV)">
          <svg width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M15.172 7l-6.586 6.586a2 2 0 102.828 2.828l6.414-6.586a4 4 0 00-5.656-5.656l-6.415 6.585a6 6 0 108.486 8.486L20.5 13"/></svg>
        </button>
        <button class="action-btn" id="micBtn" title="Speak in Tamil or English">
          <svg width="18" height="18" fill="currentColor" viewBox="0 0 24 24"><path d="M12 14c1.66 0 3-1.34 3-3V5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 3z"/><path d="M17 11c0 2.76-2.24 5-5 5s-5-2.24-5-5H5c0 3.53 2.61 6.43 6 6.92V21h2v-3.08c3.39-.49 6-3.39 6-6.92h-2z"/></svg>
        </button>
        <input type="text" class="chat-input" id="userInput" placeholder="Type your message or question..." />
        <button class="send-btn" id="sendBtn">
          <svg width="15" height="15" fill="currentColor" viewBox="0 0 24 24"><path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z"/></svg>
        </button>
      </div>
      <div class="support-bar" id="supportBar">
        <span id="supportText">Need help? <a class="support-link" id="humanAgentBtn">Talk to a Human Agent</a></span>
        <span id="tawkActiveControls" style="display:none; align-items:center; justify-content:center; gap:8px;">
          <span>💬 Live Support Active</span>
          <button id="hideTawkBtn" style="background:#fee2e2; color:#b91c1c; border:1px solid #fca5a5; border-radius:10px; padding:2px 8px; font-size:11px; cursor:pointer; font-weight:600;">❌ Remove Live Chat</button>
        </span>
      </div>
    </div>
  `;

  shadow.innerHTML = template;

  const toggleBtn = shadow.getElementById("toggleBtn");
  const chatWin = shadow.getElementById("chatWin");
  const closeChatBtn = shadow.getElementById("closeChatBtn");
  const msgList = shadow.getElementById("msgList");
  const userInput = shadow.getElementById("userInput");
  const sendBtn = shadow.getElementById("sendBtn");
  const micBtn = shadow.getElementById("micBtn");
  const attachBtn = shadow.getElementById("attachBtn");
  const filePicker = shadow.getElementById("filePicker");
  const humanAgentBtn = shadow.getElementById("humanAgentBtn");
  const supportText = shadow.getElementById("supportText");
  const tawkActiveControls = shadow.getElementById("tawkActiveControls");
  const hideTawkBtn = shadow.getElementById("hideTawkBtn");
  const botHeader = shadow.getElementById("botHeader");
  const newChatBtn = shadow.getElementById("newChatBtn");
  const historyBtn = shadow.getElementById("historyBtn");
  const historyView = shadow.getElementById("historyView");
  const historyList = shadow.getElementById("historyList");
  const closeHistoryBtn = shadow.getElementById("closeHistoryBtn");
  const historyNewChatBtn = shadow.getElementById("historyNewChatBtn");
  const historyTitle = shadow.getElementById("historyTitle");
  const muteBtn = shadow.getElementById("muteBtn");
  const muteIcon = shadow.getElementById("muteIcon");
  const muteLabel = shadow.getElementById("muteLabel");
  const explicitUnmute = (
    (scriptUrlParams && (scriptUrlParams.get("mute") === "false" || scriptUrlParams.get("mute_voice") === "false")) ||
    (currentScript && currentScript.getAttribute && (currentScript.getAttribute("data-mute") === "false" || currentScript.getAttribute("data-voice") === "unmuted"))
  );
  let isVoiceMuted = !explicitUnmute;
  try {
    const savedMute = localStorage.getItem("chat_voice_muted");
    if (savedMute !== null) {
      isVoiceMuted = savedMute === "true";
    }
  } catch (_) {}

  function updateMuteUI() {
    if (!muteBtn) return;
    if (isVoiceMuted) {
      muteBtn.classList.add("muted");
      if (muteIcon) muteIcon.textContent = "🔇";
      muteBtn.title = activeLang === "ta" ? "ஒலியை இயக்கு (Unmute voice)" : "Unmute voice output";
      muteBtn.setAttribute("aria-label", muteBtn.title);
    } else {
      muteBtn.classList.remove("muted");
      if (muteIcon) muteIcon.textContent = "🔊";
      muteBtn.title = activeLang === "ta" ? "ஒலியை முடக்கு (Mute voice)" : "Mute voice output";
      muteBtn.setAttribute("aria-label", muteBtn.title);
    }
  }

  function toggleMute() {
    isVoiceMuted = !isVoiceMuted;
    try { localStorage.setItem("chat_voice_muted", String(isVoiceMuted)); } catch (_) {}
    if (isVoiceMuted) {
      stopCurrentAudio();
    }
    updateMuteUI();
  }

  if (muteBtn) {
    muteBtn.onclick = () => toggleMute();
  }
  updateMuteUI();

  // Make both chat window (via header) and floating button draggable
  (function enableDrag() {
    const headerEl = shadow.querySelector(".chat-header");
    if (headerEl && chatWin) {
      headerEl.style.touchAction = "none";
      let dragging = false;
      let startX = 0;
      let startY = 0;
      let origLeft = 0;
      let origTop = 0;

      headerEl.addEventListener("pointerdown", (e) => {
        if (e.button !== 0 || (e.target && e.target.closest && e.target.closest("button, select, input, a"))) return;
        dragging = true;
        const rect = chatWin.getBoundingClientRect();
        origLeft = rect.left;
        origTop = rect.top;
        startX = e.clientX;
        startY = e.clientY;
        chatWin.style.left = `${origLeft}px`;
        chatWin.style.top = `${origTop}px`;
        chatWin.style.right = "auto";
        chatWin.style.bottom = "auto";
        try { headerEl.setPointerCapture(e.pointerId); } catch (_) {}
        e.preventDefault();
      });

      headerEl.addEventListener("pointermove", (e) => {
        if (!dragging) return;
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        const maxLeft = Math.max(0, window.innerWidth - chatWin.offsetWidth);
        const maxTop = Math.max(0, window.innerHeight - chatWin.offsetHeight);
        chatWin.style.left = `${Math.min(Math.max(0, origLeft + dx), maxLeft)}px`;
        chatWin.style.top = `${Math.min(Math.max(0, origTop + dy), maxTop)}px`;
      });

      const stopWinDrag = (e) => {
        if (!dragging) return;
        dragging = false;
        try { headerEl.releasePointerCapture(e.pointerId); } catch (_) {}
      };
      headerEl.addEventListener("pointerup", stopWinDrag);
      headerEl.addEventListener("pointercancel", stopWinDrag);
    }

    if (toggleBtn) {
      toggleBtn.style.touchAction = "none";
      let btnDragging = false;
      let btnMoved = false;
      let bStartX = 0;
      let bStartY = 0;
      let bOrigLeft = 0;
      let bOrigTop = 0;

      toggleBtn.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return;
        btnDragging = true;
        btnMoved = false;
        const rect = toggleBtn.getBoundingClientRect();
        bOrigLeft = rect.left;
        bOrigTop = rect.top;
        bStartX = e.clientX;
        bStartY = e.clientY;
        try { toggleBtn.setPointerCapture(e.pointerId); } catch (_) {}
      });

      toggleBtn.addEventListener("pointermove", (e) => {
        if (!btnDragging) return;
        const dx = e.clientX - bStartX;
        const dy = e.clientY - bStartY;
        if (!btnMoved && Math.hypot(dx, dy) < 5) return;
        btnMoved = true;
        const maxLeft = Math.max(0, window.innerWidth - toggleBtn.offsetWidth);
        const maxTop = Math.max(0, window.innerHeight - toggleBtn.offsetHeight);
        toggleBtn.style.left = `${Math.min(Math.max(0, bOrigLeft + dx), maxLeft)}px`;
        toggleBtn.style.top = `${Math.min(Math.max(0, bOrigTop + dy), maxTop)}px`;
        toggleBtn.style.right = "auto";
        toggleBtn.style.bottom = "auto";
      });

      const stopBtnDrag = (e) => {
        if (!btnDragging) return;
        btnDragging = false;
        try { toggleBtn.releasePointerCapture(e.pointerId); } catch (_) {}
        if (btnMoved) {
          toggleBtn.dataset.justDragged = "1";
          setTimeout(() => { delete toggleBtn.dataset.justDragged; }, 150);
        }
      };
      toggleBtn.addEventListener("pointerup", stopBtnDrag);
      toggleBtn.addEventListener("pointercancel", stopBtnDrag);
    }
  })();
  try { localStorage.removeItem("chat_voice_engine"); } catch (_) {}
  let isCallModeActive = false;
  let isSpeaking = false;
  let isProcessingMessage = false;

  // Shared Audio, Pipeline, and Speech Engine state (declared upfront to prevent Temporal Dead Zone ReferenceErrors)
  let sharedAudio = new Audio();
  let audioUnlocked = false;
  let currentAudio = null;
  let currentPipelineAudio = null;
  let currentPlayingBtn = null;
  let pipelineActive = false;
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  let recognition = null;

  function playListeningChime() {
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return;
      const ctx = new AudioContextClass();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.type = "sine";
      // Gentle two-tone chime: D5 (587.33Hz) then A5 (880Hz)
      osc.frequency.setValueAtTime(587.33, ctx.currentTime);
      osc.frequency.setValueAtTime(880, ctx.currentTime + 0.08);
      gain.gain.setValueAtTime(0.1, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
      osc.start(ctx.currentTime);
      osc.stop(ctx.currentTime + 0.25);
    } catch (_) {}
  }

  function endCallMode() {
    isCallModeActive = false;
    isSpeaking = false;
  }

  function removeTawkTo(notify = true) {
    if (window.Tawk_API && typeof window.Tawk_API.hideWidget === "function") {
      try { window.Tawk_API.hideWidget(); } catch (_) {}
    }
    // Visually hide any injected Tawk elements or iframes in the host DOM
    document.querySelectorAll('iframe[src*="tawk.to"], div[id*="tawk"], div[class*="tawk"]').forEach(el => {
      try {
        el.style.setProperty("display", "none", "important");
      } catch (_) {
        el.style.display = "none";
      }
    });

    if (tawkActiveControls) tawkActiveControls.style.display = "none";
    if (supportText) supportText.style.display = "inline";

    if (notify) {
      appendMessage(
        "system-note",
        activeLang === "ta"
          ? "✅ Tawk.to நேரடி அரட்டை விட்ஜெட் திரையிலிருந்து அகற்றப்பட்டது."
          : "✅ Tawk.to live chat widget removed from screen."
      );
    }
  }

  if (hideTawkBtn) {
    hideTawkBtn.onclick = () => removeTawkTo(true);
  }

  function resetConversation(clearMessages = true, welcomeText = null) {
    stopCurrentAudio();
    endCallMode();
    removeTawkTo(false);
    activeConvId = null;
    storageKeys = getStorageKeys(candidateId);
    try { localStorage.removeItem(storageKeys.convKey); } catch (_) {}
    try { localStorage.removeItem("chat_active_conv_id"); } catch (_) {}
    welcomeSpoken = false;
    if (filePicker) filePicker.value = "";
    if (clearMessages) {
      msgList.innerHTML = "";
      const greeting = welcomeText || (activeLang === "ta" ? (widgetConfig.welcome_message_ta || "வணக்கம்! சொல்லுங்க, உங்களுக்கு நான் எப்படி உதவலாம்?") : (widgetConfig.welcome_message_en || "Hello! How can I assist you today?"));
      appendMessage("bot", greeting);
    }
  }

  function checkAndSyncHistoryVisibility() {
    if (!historyBtn) return;
    if (!candidateId) {
      historyBtn.style.display = "none";
      return;
    }
    const q = new URLSearchParams({
      website_id: websiteId || "site_demo",
      user_id: candidateId,
      limit: "5",
    });
    fetch(`${apiBase}/api/v1/chat/conversations?${q.toString()}`, { headers: authHeaders() })
      .then(r => r.json())
      .then(data => {
        const convs = (data && data.conversations) ? data.conversations : [];
        if (convs.length > 0) {
          historyBtn.style.display = "inline-flex";
        } else {
          historyBtn.style.display = "none";
        }
      })
      .catch(() => {
        historyBtn.style.display = "none";
      });
  }

  function toggleHistoryView() {
    if (!historyView) return;
    if (historyView.style.display === "flex") {
      closeHistoryView();
    } else {
      openHistoryView();
    }
  }

  function openHistoryView() {
    endCallMode();
    stopCurrentAudio();
    if (!historyView) return;
    historyView.style.display = "flex";
    if (historyList) {
      historyList.innerHTML = `<div class="history-empty">⏳ ${activeLang === "ta" ? "முந்தைய உரையாடல்கள் ஏற்றப்படுகின்றன..." : "Loading past conversations..."}</div>`;
    }

    const q = new URLSearchParams({
      website_id: websiteId || "site_demo",
    });
    if (candidateId) {
      q.append("user_id", candidateId);
    } else {
      q.append("session_id", activeSessionId);
    }

    fetch(`${apiBase}/api/v1/chat/conversations?${q.toString()}`, { headers: authHeaders() })
      .then(r => r.json())
      .then(data => {
        if (!historyList) return;
        historyList.innerHTML = "";
        const convs = (data && data.conversations) ? data.conversations : [];
        if (convs.length === 0) {
          historyList.innerHTML = `<div class="history-empty">${activeLang === "ta" ? "முந்தைய உரையாடல்கள் எதுவும் இல்லை.<br>நீங்கள் பேசத் தொடங்கும் புதிய உரையாடல்கள் இங்கே சேமிக்கப்படும்." : "No past conversations found yet.<br>New chats you start will appear here."}</div>`;
          return;
        }

        convs.forEach(c => {
          const item = document.createElement("div");
          item.className = "history-item" + (c.conversation_id === activeConvId ? " active" : "");
          item.dataset.convId = c.conversation_id;

          const info = document.createElement("div");
          info.className = "history-item-info";

          const title = document.createElement("div");
          title.className = "history-item-title";
          title.textContent = c.title || (activeLang === "ta" ? "உரையாடல்" : "Conversation");

          const meta = document.createElement("div");
          meta.className = "history-item-meta";
          meta.innerHTML = `
            <span>🕒 ${formatTimestamp(c.updated_at || c.created_at)}</span>
            <span class="history-item-badge">${c.message_count || 0} msgs</span>
            ${c.conversation_id === activeConvId ? `<span style="color:${widgetConfig.primary_color};font-weight:600;">● Active</span>` : ""}
          `;

          info.appendChild(title);
          info.appendChild(meta);
          item.appendChild(info);

          // Delete button
          const delBtn = document.createElement("button");
          delBtn.className = "history-item-del";
          delBtn.innerHTML = `🗑️`;
          delBtn.title = activeLang === "ta" ? "இந்த உரையாடலை நீக்கு" : "Delete this conversation";
          delBtn.onclick = (e) => {
            e.stopPropagation();
            deleteConversationFromHistory(c.conversation_id, item);
          };
          item.appendChild(delBtn);

          // Click to load conversation
          item.onclick = () => {
            loadConversation(c.conversation_id);
          };

          historyList.appendChild(item);
        });
      })
      .catch(() => {
        if (historyList) {
          historyList.innerHTML = `<div class="history-empty" style="color:#ef4444;">${activeLang === "ta" ? "வரலாற்றை ஏற்றுவதில் பிழை ஏற்பட்டது." : "Failed to load chat history."}</div>`;
        }
      });
  }

  function closeHistoryView() {
    if (historyView) historyView.style.display = "none";
  }

  function deleteConversationFromHistory(convId, itemElement) {
    if (!convId) return;
    fetch(`${apiBase}/api/v1/chat/conversations/${convId}?website_id=${encodeURIComponent(websiteId)}`, { method: "DELETE", headers: authHeaders() })
      .then(() => {
        checkAndSyncHistoryVisibility();
      })
      .catch(() => {});
    if (itemElement) {
      itemElement.style.opacity = "0";
      itemElement.style.transform = "translateX(10px)";
      setTimeout(() => {
        itemElement.remove();
        if (historyList && historyList.children.length === 0) {
          historyList.innerHTML = `<div class="history-empty">${activeLang === "ta" ? "முந்தைய உரையாடல்கள் எதுவும் இல்லை." : "No past conversations found."}</div>`;
          checkAndSyncHistoryVisibility();
        }
      }, 200);
    }
    if (activeConvId === convId) {
      resetConversation(true);
    }
  }

  function loadConversation(convId) {
    if (!convId) return;
    stopCurrentAudio();
    endCallMode();
    closeHistoryView();

    activeConvId = convId;
    storageKeys = getStorageKeys(candidateId);
    try { localStorage.setItem(storageKeys.convKey, convId); } catch (_) {}

    msgList.innerHTML = `<div class="msg-group system-note"><div class="msg system-note">⏳ ${activeLang === "ta" ? "உரையாடல் ஏற்றப்படுகிறது..." : "Loading conversation..."}</div></div>`;

    fetch(`${apiBase}/api/v1/chat/conversations/${convId}?website_id=${encodeURIComponent(websiteId)}`, { headers: authHeaders() })
      .then(r => r.json())
      .then(data => {
        msgList.innerHTML = "";
        const msgs = (data && data.messages) ? data.messages : [];
        if (msgs.length === 0) {
          appendMessage("bot", (activeLang === "ta" ? widgetConfig.welcome_message_ta : widgetConfig.welcome_message_en) || "Hello! How can I assist you today?");
          return;
        }

        // Render each interaction
        msgs.forEach(m => {
          if (m.user_message) {
            appendMessage("user", m.user_message, [], null, m.message_id, "pair_" + m.message_id);
          }
          if (m.bot_reply) {
            appendMessage("bot", m.bot_reply, m.citations || [], m.action || null, m.message_id, "pair_" + m.message_id);
          }
        });

        appendMessage(
          "system-note",
          activeLang === "ta"
            ? `📜 முந்தைய உரையாடல் "${data.title || "உரையாடல்"}" திறக்கப்பட்டது (${msgs.length} பதில்கள்). நீங்கள் தொடர்ந்து பேசலாம்!`
            : `📜 Loaded past conversation: "${data.title || "Chat"}" (${msgs.length} replies). You can continue chatting!`
        );
        msgList.scrollTop = msgList.scrollHeight;
      })
      .catch(() => {
        msgList.innerHTML = "";
        appendMessage("system-note", activeLang === "ta" ? "❌ உரையாடலை ஏற்றுவதில் பிழை." : "❌ Failed to load conversation.");
      });
  }

  function formatTimestamp(ts) {
    if (!ts) return "";
    try {
      const d = new Date(ts.replace(" ", "T"));
      if (isNaN(d.getTime())) return ts.substring(0, 16);
      return d.toLocaleDateString("en-IN", { day: "numeric", month: "short" }) + ", " + d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true });
    } catch (_) {
      return ts.substring(0, 16);
    }
  }

  if (historyBtn) {
    historyBtn.onclick = () => toggleHistoryView();
  }
  if (closeHistoryBtn) {
    closeHistoryBtn.onclick = () => closeHistoryView();
  }
  if (historyNewChatBtn) {
    historyNewChatBtn.onclick = () => {
      closeHistoryView();
      resetConversation(true);
      speakWelcomeGreeting();
    };
  }

  if (newChatBtn) {
    newChatBtn.onclick = () => {
      unlockAudioPlayback();
      closeHistoryView();
      resetConversation(true);
      speakWelcomeGreeting();
    };
  }

  // Fetch website config
  fetch(`${apiBase}/api/v1/chat/widget-config/${websiteId}`)
    .then(r => r.json())
    .then(cfg => {
      Object.assign(widgetConfig, cfg);
      if (cfg.primary_color) {
        hostDiv.style.setProperty("--cb-primary", cfg.primary_color);
        hostDiv.style.setProperty("--cb-secondary", cfg.secondary_color || cfg.primary_color);
      }
      if (cfg.default_language) {
        activeLang = cfg.default_language;
      }
      botHeader.textContent = (widgetConfig.bot_name === "Universal Assistant" || !widgetConfig.bot_name) ? "AI Assistant" : widgetConfig.bot_name;
    })
    .catch(() => {});

  // Pre-unlocked HTML5 Audio element for seamless auto-speech without browser autoplay blocks
  function unlockAudioPlayback() {
    if (audioUnlocked) return;
    audioUnlocked = true;
    try {
      sharedAudio.src = "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";
      sharedAudio.play().then(() => {
        sharedAudio.pause();
      }).catch(() => {});
    } catch (_) {}
  }

  // Welcome voice greeting trigger on initial widget open
  function speakWelcomeGreeting() {
    if (isVoiceMuted || welcomeSpoken || msgList.children.length > 2) return;
    welcomeSpoken = true;
    unlockAudioPlayback();
    const welcomeVoiceText = activeLang === "ta" ? "வணக்கம்! சொல்லுங்க, என்ன உதவி வேணும்?" : "Hello! How can I assist you today?";
    const firstSpeakBtn = msgList.querySelector(".speak-btn");
    playSpeech(welcomeVoiceText, activeLang, firstSpeakBtn);
  }

  // Fetch candidate's role-specific package questions (Admin, Worker, User) & initialize session
  const suggBox = shadow.getElementById("suggBox");
  const suggList = shadow.getElementById("suggList");
  const suggTitle = shadow.getElementById("suggTitle");

  let isInitializingSession = false;
  function renderSuggestedChips(questions, packageName, role) {
    if (!questions || questions.length === 0) return;
    const roleLabels = {
      admin: activeLang === "ta" ? "👑 நிர்வாகக் கேள்விகள்" : "👑 Admin Questions",
      worker: activeLang === "ta" ? "🛠️ பணியாளர் கேள்விகள்" : "🛠️ Worker Questions",
      user: activeLang === "ta" ? "💡 பரிந்துரைக்கப்பட்ட கேள்விகள்" : "💡 Suggested Questions"
    };
    suggTitle.textContent = roleLabels[role] || (packageName || "💡 Suggested Questions");
    suggList.innerHTML = "";
    questions.forEach(q => {
      const chip = document.createElement("button");
      chip.className = "sugg-chip";
      chip.textContent = q;
      chip.onclick = () => {
        unlockAudioPlayback();
        userInput.value = q;
        sendMessage();
      };
      suggList.appendChild(chip);
    });
    suggBox.style.display = "flex";
  }

  function initUserSession(forceReload = false) {
    if (isInitializingSession) return;
    isInitializingSession = true;

    const payload = {
      website_id: websiteId || "site_demo",
      user_id: candidateId,
      package_id: packageId || "default_pkg",
      role: candidateRole || "user",
      name: candidateName,
      email: candidateEmail,
      package_questions: customPackageQuestions,
      session_id: activeSessionId,
    };

    ensureSessionToken().then(() => {
      fetch(`${apiBase}/api/v1/chat/init`, {
        method: "POST",
        headers: authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify(payload),
      })
        .then(r => r.json())
        .then(data => {
          isInitializingSession = false;
          if (!data || data.status !== "success") return;

          // Set deterministic conversation_id (package_id + user_id)
          if (data.conversation_id) {
            activeConvId = data.conversation_id;
            storageKeys = getStorageKeys(candidateId);
            try { localStorage.setItem(storageKeys.convKey, activeConvId); } catch (_) {}
            try { localStorage.setItem("chat_active_conv_id", activeConvId); } catch (_) {}
          }

          // Show/hide History option based on whether they already made conversations;
          // always keep the chat window fresh on page load/refresh (user can click History to view past chats)
          if (data.has_history) {
            historyBtn.style.display = "inline-flex";
          } else {
            // New user who hasn't made any conversations yet -> hide history button
            historyBtn.style.display = "none";
          }

          // Update suggested question chips
          if (data.suggested_questions && data.suggested_questions.length > 0) {
            renderSuggestedChips(data.suggested_questions, data.package_name, data.role);
          }
        })
        .catch(err => {
          isInitializingSession = false;
          console.log("Chat init note:", err);
        });
    });
  }

  function loadRoleSuggestions() {
    initUserSession();
  }
  loadRoleSuggestions();

  // Toggle open/close
  if (closeChatBtn) {
    closeChatBtn.onclick = () => {
      chatWin.classList.remove("open");
    };
  }

  toggleBtn.onclick = () => {
    if (toggleBtn.dataset.justDragged) return;
    unlockAudioPlayback();
    chatWin.classList.toggle("open");
    if (chatWin.classList.contains("open")) {
      if (typeof syncHostUserFromEnv === "function") syncHostUserFromEnv();
      userInput.focus();
      speakWelcomeGreeting();
      initUserSession();
    }
  };

  // Safe Markdown to HTML formatter (supports bold, italic, headings, lists, and tables)
  function formatMarkdown(text) {
    let escaped = String(text || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");

    // Extract fenced code blocks first so internal newlines/characters aren't mangled
    const codeBlocks = [];
    escaped = escaped.replace(/```(\w+)?\s*([\s\S]*?)```/g, (_, lang, code) => {
      const idx = codeBlocks.length;
      const label = (lang || "CODE").toUpperCase();
      codeBlocks.push(
        `<div class="msg-code-wrap"><div class="msg-code-bar"><span>${label}</span><button type="button" class="msg-code-copy">Copy</button></div><pre class="msg-code"><code>${code.trim()}</code></pre></div>`
      );
      return `__CODE_BLOCK_${idx}__`;
    });

    // Parse markdown tables line-by-line
    const lines = escaped.split("\n");
    const out = [];
    let i = 0;
    while (i < lines.length) {
      if (lines[i].trim().startsWith("|") && i + 1 < lines.length && /^\s*\|[\s\-:|]+\|\s*$/.test(lines[i + 1])) {
        const headerCells = lines[i].trim().slice(1, -1).split("|").map(c => c.trim());
        let tbl = '<div class="msg-table-wrap"><table><thead><tr>' +
          headerCells.map(c => `<th>${c}</th>`).join("") +
          '</tr></thead><tbody>';
        i += 2;
        while (i < lines.length && lines[i].trim().startsWith("|")) {
          const rowCells = lines[i].trim().slice(1, -1).split("|").map(c => c.trim());
          tbl += '<tr>' + rowCells.map(c => `<td>${c}</td>`).join("") + '</tr>';
          i++;
        }
        tbl += '</tbody></table></div>';
        out.push(tbl);
      } else {
        out.push(lines[i]);
        i++;
      }
    }

    let html = out.join("\n");
    html = html.replace(/^###\s+(.*)$/gm, "<h3>$1</h3>");
    html = html.replace(/^####\s+(.*)$/gm, "<h4>$1</h4>");
    html = html.replace(/^---$/gm, "<hr style='border:none;border-top:1px solid #e5e7eb;margin:6px 0;'>");
    html = html.replace(/\*\*(.*?)\*\*/g, "<strong>$1</strong>");
    html = html.replace(/\*(.*?)\*/g, "<em>$1</em>");
    html = html.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank" style="color:#2563eb;font-weight:600;text-decoration:underline;">$1</a>');
    html = html.replace(/`([^`]+)`/g, "<code>$1</code>");
    html = html.replace(/^\s*[-*]\s+(.*)$/gm, "<li>$1</li>");
    html = html.replace(/(<li>.*<\/li>\n?)+/g, m => `<ul>${m.replace(/\n/g, "")}</ul>`);
    html = html.replace(/\n/g, "<br>");
    codeBlocks.forEach((block, idx) => {
      html = html.replace(`__CODE_BLOCK_${idx}__`, block);
    });
    return html;
  }

  // Append message to UI with Edit and Delete options
  function appendMessage(role, text, citations = [], action = null, messageId = null, pairId = null) {
    const group = document.createElement("div");
    group.className = `msg-group ${role}`;
    if (messageId) group.dataset.messageId = messageId;
    if (pairId) group.dataset.pairId = pairId;

    const div = document.createElement("div");
    div.className = `msg ${role}`;

    const textSpan = document.createElement("div");
    textSpan.className = "msg-text";

    if (role === "bot") {
      textSpan.innerHTML = formatMarkdown(text);
      textSpan.querySelectorAll(".msg-code-copy").forEach((btn) => {
        btn.onclick = () => {
          const codeEl = btn.closest(".msg-code-wrap")?.querySelector("code");
          const raw = (codeEl ? codeEl.textContent : "").replace(/\s+/g, " ").trim();
          if (raw && navigator.clipboard) {
            navigator.clipboard.writeText(raw).then(() => {
              btn.textContent = "✓ Copied";
              setTimeout(() => { btn.textContent = "Copy"; }, 1500);
            }).catch(() => {});
          }
        };
      });
      div.appendChild(textSpan);

      if (action) {
        const actionBadge = document.createElement("div");
        actionBadge.style.cssText = "margin-top: 6px; padding: 4px 8px; background: #dbeafe; color: #1e40af; border-radius: 6px; font-size: 11.5px; font-weight: 600; display: inline-flex; align-items: center; gap: 4px;";
        actionBadge.innerHTML = `⚡ Website Action: <span>${action.label || action.action_type}</span>`;
        div.appendChild(actionBadge);
      }
    } else {
      textSpan.textContent = text;
      div.appendChild(textSpan);
    }
    group.appendChild(div);

    let createdSpeakBtn = null;
    if (role === "user" || role === "bot") {
      const toolbar = document.createElement("div");
      toolbar.className = "msg-toolbar";

      if (role === "bot") {
        if (widgetConfig.allow_speech_output) {
          const speakBtn = document.createElement("button");
          speakBtn.className = "msg-tool-btn";
          speakBtn.innerHTML = `🔊 Listen`;
          speakBtn.onclick = () => toggleSpeech(text, activeLang, speakBtn);
          toolbar.appendChild(speakBtn);
          createdSpeakBtn = speakBtn;
        }

        if (citations && citations.length > 0) {
          citations.forEach(c => {
            const citTag = document.createElement("span");
            citTag.className = "citation-tag";
            citTag.textContent = `📌 ${c.title || "Source"}`;
            citTag.title = c.snippet || "";
            toolbar.appendChild(citTag);
          });
        }
      }

      // Copy Button
      const copyBtn = document.createElement("button");
      copyBtn.className = "msg-tool-btn";
      copyBtn.innerHTML = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg> Copy`;
      copyBtn.title = activeLang === "ta" ? "நகலெடு" : "Copy text";
      copyBtn.onclick = () => {
        try {
          navigator.clipboard.writeText(text);
          copyBtn.innerHTML = `✓ Copied`;
          setTimeout(() => {
            copyBtn.innerHTML = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg> Copy`;
          }, 1500);
        } catch (_) {}
      };
      toolbar.appendChild(copyBtn);

      // Delete Button (Available for both User and Bot messages)
      const deleteBtn = document.createElement("button");
      deleteBtn.className = "msg-tool-btn danger";
      deleteBtn.innerHTML = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg> Delete`;
      deleteBtn.title = activeLang === "ta" ? "செய்தியை நீக்கு" : "Delete message";
      deleteBtn.onclick = () => deleteMessageElement(group);
      toolbar.appendChild(deleteBtn);

      group.appendChild(toolbar);
    }

    msgList.appendChild(group);
    msgList.scrollTop = msgList.scrollHeight;
    return { group, element: div, textSpan, speakBtn: createdSpeakBtn };
  }

  // Open inline editor for a user message
  function openInlineEdit(group, msgBubble, textSpan) {
    if (group.querySelector(".msg-edit-box")) return;

    const currentText = textSpan.textContent.replace(/\s*\(edited\)$/, "");
    msgBubble.style.display = "none";
    const toolbar = group.querySelector(".msg-toolbar");
    if (toolbar) toolbar.style.display = "none";

    const editBox = document.createElement("div");
    editBox.className = "msg-edit-box";

    const textarea = document.createElement("textarea");
    textarea.className = "msg-edit-textarea";
    textarea.value = currentText;
    textarea.placeholder = activeLang === "ta" ? "உங்கள் செய்தியைத் திருத்துங்கள்..." : "Edit your message...";

    const actions = document.createElement("div");
    actions.className = "msg-edit-actions";

    const cancelBtn = document.createElement("button");
    cancelBtn.className = "msg-edit-btn msg-edit-cancel";
    cancelBtn.textContent = activeLang === "ta" ? "ரத்து (Cancel)" : "Cancel";
    cancelBtn.onclick = () => {
      editBox.remove();
      msgBubble.style.display = "block";
      if (toolbar) toolbar.style.display = "flex";
    };

    const saveBtn = document.createElement("button");
    saveBtn.className = "msg-edit-btn msg-edit-save";
    saveBtn.textContent = activeLang === "ta" ? "மாற்றி அனுப்பு (Save & Send)" : "Save & Send";
    saveBtn.onclick = () => {
      const newText = textarea.value.trim();
      if (!newText) return;
      if (newText === currentText) {
        editBox.remove();
        msgBubble.style.display = "block";
        if (toolbar) toolbar.style.display = "flex";
        return;
      }

      // Update text in UI
      textSpan.textContent = newText;
      let badge = msgBubble.querySelector(".edited-badge");
      if (!badge) {
        badge = document.createElement("span");
        badge.className = "edited-badge";
        badge.textContent = "(edited)";
        msgBubble.appendChild(badge);
      }
      editBox.remove();
      msgBubble.style.display = "block";
      if (toolbar) toolbar.style.display = "flex";

      const oldMsgId = group.dataset.messageId;
      const pairId = group.dataset.pairId;

      // Remove the previous bot response that answered this old question
      if (pairId) {
        const pairedBotMsg = msgList.querySelector(`.msg-group.bot[data-pair-id="${pairId}"]`);
        if (pairedBotMsg) {
          deleteMessageElement(pairedBotMsg, false);
        }
      }

      // Delete old message record in MongoDB
      if (oldMsgId) {
        fetch(`${apiBase}/api/v1/chat/messages/${oldMsgId}`, {
          method: "DELETE", headers: authHeaders(),
        }).catch(() => {});
      }

      // Generate a new fresh pairId for the updated interaction
      const newPairId = "pair_" + Date.now();
      group.dataset.pairId = newPairId;
      delete group.dataset.messageId;

      // Send the edited prompt to chatbot backend
      sendMessageWithText(newText, false, newPairId, group);
    };

    textarea.onkeydown = (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        saveBtn.click();
      } else if (e.key === "Escape") {
        cancelBtn.click();
      }
    };

    actions.appendChild(cancelBtn);
    actions.appendChild(saveBtn);
    editBox.appendChild(textarea);
    editBox.appendChild(actions);

    group.insertBefore(editBox, msgBubble);
    textarea.focus();
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
  }

  // Delete message element from UI and backend database
  function deleteMessageElement(group, notifyBackend = true) {
    const msgId = group.dataset.messageId;
    const pairId = group.dataset.pairId;
    const isUser = group.classList.contains("user");

    // Stop audio immediately if speaking
    stopCurrentAudio();

    group.classList.add("msg-fade-out");

    setTimeout(() => {
      group.remove();

      // If user deletes their question, also remove the paired bot response
      if (isUser && pairId) {
        const pairedBot = msgList.querySelector(`.msg-group.bot[data-pair-id="${pairId}"]`);
        if (pairedBot) {
          pairedBot.classList.add("msg-fade-out");
          setTimeout(() => pairedBot.remove(), 200);
        }
      }

      // Delete from backend MongoDB
      if (notifyBackend && msgId) {
        fetch(`${apiBase}/api/v1/chat/messages/${msgId}`, {
          method: "DELETE", headers: authHeaders(),
        }).catch(() => {});
      }
    }, 200);
  }


  // High-Definition Neural Speech & Audio Controls (Sentence-Level Pipelined)
  function stopCurrentAudio() {
    pipelineActive = false;
    if (currentPipelineAudio) {
      try {
        currentPipelineAudio.pause();
        currentPipelineAudio.currentTime = 0;
      } catch (_) {}
      currentPipelineAudio = null;
    }
    if (currentAudio) {
      currentAudio.pause();
      currentAudio.currentTime = 0;
      currentAudio = null;
    }
    try {
      sharedAudio.pause();
      sharedAudio.currentTime = 0;
    } catch (_) {}
    if (window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
    if (currentPlayingBtn) {
      currentPlayingBtn.innerHTML = "🔊 Listen";
      currentPlayingBtn.classList.remove("playing");
      currentPlayingBtn = null;
    }
  }

  function splitIntoSentences(text) {
    if (!text) return [];
    // Split on sentence boundaries (. ? ! newline or comma in long clauses)
    const raw = text.split(/(?<=[.?!।\n])\s+/);
    return raw.map(s => s.trim()).filter(s => s.length > 1);
  }

  function sanitizeTamilTextForSpeech(text) {
    if (!text) return "";
    let cleaned = text
      .replace(/[\u00A0\u1680\u2000-\u200B\u202F\u205F\u3000]/g, " ")
      .replace(/[*#_`|]/g, " ")
      .replace(/https?:\/\/\S+/g, "")
      .replace(/(?:உங்களுக்கு\s*)?(?:வேற|வேறு)\s*(?:ஏதாச்சும்|ஏதாவது|எதாவது)\s*உதவி\s*(?:வேண்டுமா|வேணுமா|தேவையா)[?.]?/gi, "")
      .replace(/\bபார்க்கி\s*சொல்லுறேன்\b/gi, "பார்த்துச் சொல்றேன்")
      .replace(/\bபார்க்கி\b/gi, "பார்த்து")
      .replace(/\bசொல்லுறேன்\b/gi, "சொல்றேன்")
      .replace(/\bBuyer\s*\(\s*Bill\s*to\s*\)\s*details\b/gi, "வாங்குபவர் விவரங்கள்:")
      .replace(/\bBuyer\s*details\b/gi, "வாங்குபவர் விவரங்கள்:")
      .replace(/\bSeller\s*details\b/gi, "விற்பனையாளர் விவரங்கள்:")
      .replace(/\bCompany\s*:/gi, "நிறுவனம்:")
      .replace(/\bAddress\s*:/gi, "முகவரி:")
      .replace(/\bGSTIN\s*\/\s*UIN\s*:/gi, "ஜி.எஸ்.டி எண்:")
      .replace(/\bGSTIN\s*:/gi, "ஜி.எஸ்.டி எண்:")
      .replace(/\bErode\b/gi, "ஈரோடு")
      .replace(/\bEerodu\b/gi, "ஈரோடு")
      .replace(/\bCoimbatore\b/gi, "கோயம்புத்தூர்")
      .replace(/\bCovai\b/gi, "கோவை")
      .replace(/\bSalem\b/gi, "சேலம்")
      .replace(/\bChennai\b/gi, "சென்னை")
      .replace(/\bMadurai\b/gi, "மதுரை")
      .replace(/\bTirupur\b/gi, "திருப்பூர்")
      .replace(/\bTrichy\b/gi, "திருச்சி")
      .replace(/\bTamil\s*Nadu\b/gi, "தமிழ்நாடு")
      .replace(/(?<=\d),(?=\d)/g, "")
      .replace(/₹\s*([\d,]+)\.\d+/g, "₹ $1")
      .replace(/Rs\.?\s*([\d,]+)\.\d+/g, "Rs $1")
      .replace(/([\d,]+)\.00\b/g, "$1")
      .replace(/₹/g, " ரூபாய் ")
      .replace(/Rs\.?/g, " ரூபாய் ")
      .replace(/%/g, " சதவீதம் ")
      .replace(/\bபண்ணியிருக்கீங்க\b/g, "பண்ணி இருக்கீங்க")
      .replace(/\bபண்ணியிருக்கேன்\b/g, "பண்ணி இருக்கேன்")
      .replace(/\bசெலவாகியிருக்குங்க\b/g, "செலவாகி இருக்குங்க")
      .replace(/\bசெலவாகியிருக்கு\b/g, "செலவாகி இருக்கு")
      .replace(/\bசேமிக்கப்பட்டுள்ளனங்க\b/g, "சேமிக்கப்பட்டிருக்கு")
      .replace(/\bகிடைக்கின்றனங்க\b/g, "கிடைக்குது")
      .replace(/\bகிடைக்கிறதுங்க\b/g, "கிடைக்குது")
      .replace(/\bஎடுக்கப்பட்டுள்ளனங்க\b/g, "எடுக்கப்பட்டிருக்கு")
      .replace(/\bஇருக்கின்றனங்க\b/g, "இருக்கு")
      .replace(/\bஉள்ளனங்க\b/g, "இருக்கு")
      .replace(/\bவருகின்றனங்க\b/g, "வருது")
      .replace(/\bகாட்டப்பட்டுள்ளனங்க\b/g, "காட்டப்பட்டிருக்கு")
      .replace(/\bபில்கள்ல\b/g, "பில்களில்")
      .replace(/\bNo\s*[:.]?\s*(\d+)/gi, "எண் $1")
      .replace(/\bBus\s*Stand\b/gi, "பஸ் ஸ்டாண்ட்")
      .replace(/\bComplex\b/gi, "காம்ப்ளக்ஸ்")
      .replace(/\bRoad\b/gi, "ரோடு")
      .replace(/\bStreet\b/gi, "தெரு")
      .replace(/\bTechnologies\b/gi, "டெக்னாலஜிஸ்")
      .replace(/\bSoftwares\b/gi, "சாப்ட்வேர்ஸ்")
      .replace(/\bSurya\b/gi, "சூர்யா")
      .replace(/\bAgency\b/gi, "ஏஜென்சி")
      .replace(/\bElectricals\b/gi, "எலக்ட்ரிக்கல்ஸ்")
      .replace(/\bTekis\b/gi, "டெக்கிஸ்")
      .replace(/\bAI\b/g, "ஏ.ஐ")
      .replace(/\bPDF\b/g, "பி.டி.எஃப்")
      .replace(/\bG\s*Pay\b/gi, "ஜி பே")
      .replace(/[-\u2010-\u2015\u2212]\s*(\d{6})\b/g, " பின்கோடு $1")
      .replace(/\b([0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1})\b/g, (m) => m.split("").join(" "))
      // Numeric dates to Tamil month speech: e.g. 15/11/2024 or 2024-11-15 -> 15 நவம்பர் 2024
      .replace(/\b([0-3]?\d)[-/](0[1-9]|1[0-2])[-/](20\d\d|19\d\d)\b/g, (m, d, mo, y) => {
        const moMap = {"01":"ஜனவரி","1":"ஜனவரி","02":"பிப்ரவரி","2":"பிப்ரவரி","03":"மார்ச்","3":"மார்ச்","04":"ஏப்ரல்","4":"ஏப்ரல்","05":"மே","5":"மே","06":"ஜூன்","6":"ஜூன்","07":"ஜூலை","7":"ஜூலை","08":"ஆகஸ்ட்","8":"ஆகஸ்ட்","09":"செப்டம்பர்","9":"செப்டம்பர்","10":"அக்டோபர்","11":"நவம்பர்","12":"டிசம்பர்"};
        return `${d} ${moMap[mo] || mo} ${y}`;
      })
      .replace(/\b(20\d\d|19\d\d)[-/](0[1-9]|1[0-2])[-/]([0-3]?\d)\b/g, (m, y, mo, d) => {
        const moMap = {"01":"ஜனவரி","1":"ஜனவரி","02":"பிப்ரவரி","2":"பிப்ரவரி","03":"மார்ச்","3":"மார்ச்","04":"ஏப்ரல்","4":"ஏப்ரல்","05":"மே","5":"மே","06":"ஜூன்","6":"ஜூன்","07":"ஜூலை","7":"ஜூலை","08":"ஆகஸ்ட்","8":"ஆகஸ்ட்","09":"செப்டம்பர்","9":"செப்டம்பர்","10":"அக்டோபர்","11":"நவம்பர்","12":"டிசம்பர்"};
        return `${d} ${moMap[mo] || mo} ${y}`;
      })
      // Attached colloquial Tamil locative & dative suffixes: e.g. November-ல, Nov-ல -> நவம்பர்ல
      .replace(/\bJan(?:uary)?[- ]?(?:ல|ல்|இல்)\b/gi, "ஜனவரில")
      .replace(/\bFeb(?:ruary)?[- ]?(?:ல|ல்|இல்)\b/gi, "பிப்ரவரில")
      .replace(/\bMar(?:ch)?[- ]?(?:ல|ல்|இல்)\b/gi, "மார்ச்ல")
      .replace(/\bApr(?:il)?[- ]?(?:ல|ல்|இல்)\b/gi, "ஏப்ரல்ல")
      .replace(/\bMay[- ]?(?:ல|ல்|இல்)\b/gi, "மே மாசத்துல")
      .replace(/\bJun(?:e)?[- ]?(?:ல|ல்|இல்)\b/gi, "ஜூன்ல")
      .replace(/\bJul(?:y)?[- ]?(?:ல|ல்|இல்)\b/gi, "ஜூலைல")
      .replace(/\bAug(?:ust)?[- ]?(?:ல|ல்|இல்)\b/gi, "ஆகஸ்ட்ல")
      .replace(/\bSep(?:t(?:ember)?)?[- ]?(?:ல|ல்|இல்)\b/gi, "செப்டம்பர்ல")
      .replace(/\bOct(?:ober)?[- ]?(?:ல|ல்|இல்)\b/gi, "அக்டோபர்ல")
      .replace(/\bNov(?:ember)?[- ]?(?:ல|ல்|இல்)\b/gi, "நவம்பர்ல")
      .replace(/\bDec(?:ember)?[- ]?(?:ல|ல்|இல்)\b/gi, "டிசம்பர்ல")
      .replace(/\bJan(?:uary)?[- ]?க்கு\b/gi, "ஜனவரிக்கு")
      .replace(/\bFeb(?:ruary)?[- ]?க்கு\b/gi, "பிப்ரவரிக்கு")
      .replace(/\bMar(?:ch)?[- ]?க்கு\b/gi, "மார்ச்சுக்கு")
      .replace(/\bApr(?:il)?[- ]?க்கு\b/gi, "ஏப்ரலுக்கு")
      .replace(/\bMay[- ]?க்கு\b/gi, "மே மாதத்துக்கு")
      .replace(/\bJun(?:e)?[- ]?க்கு\b/gi, "ஜூனுக்கு")
      .replace(/\bJul(?:y)?[- ]?க்கு\b/gi, "ஜூலைக்கு")
      .replace(/\bAug(?:ust)?[- ]?க்கு\b/gi, "ஆகஸ்ட்டுக்கு")
      .replace(/\bSep(?:t(?:ember)?)?[- ]?க்கு\b/gi, "செப்டம்பருக்கு")
      .replace(/\bOct(?:ober)?[- ]?க்கு\b/gi, "அக்டோபருக்கு")
      .replace(/\bNov(?:ember)?[- ]?க்கு\b/gi, "நவம்பருக்கு")
      .replace(/\bDec(?:ember)?[- ]?க்கு\b/gi, "டிசம்பருக்கு")
      // Dates with day + month + year: e.g. 15-Nov-2024, 15/Nov/2024, 15 Nov 2024
      .replace(/\b(\d{1,2})(?:st|nd|rd|th)?[-\s/]+Jan(?:uary)?[-\s/]+(\d{2,4})\b/gi, "$1 ஜனவரி $2")
      .replace(/\b(\d{1,2})(?:st|nd|rd|th)?[-\s/]+Feb(?:ruary)?[-\s/]+(\d{2,4})\b/gi, "$1 பிப்ரவரி $2")
      .replace(/\b(\d{1,2})(?:st|nd|rd|th)?[-\s/]+Mar(?:ch)?[-\s/]+(\d{2,4})\b/gi, "$1 மார்ச் $2")
      .replace(/\b(\d{1,2})(?:st|nd|rd|th)?[-\s/]+Apr(?:il)?[-\s/]+(\d{2,4})\b/gi, "$1 ஏப்ரல் $2")
      .replace(/\b(\d{1,2})(?:st|nd|rd|th)?[-\s/]+May[-\s/]+(\d{2,4})\b/gi, "$1 மே $2")
      .replace(/\b(\d{1,2})(?:st|nd|rd|th)?[-\s/]+Jun(?:e)?[-\s/]+(\d{2,4})\b/gi, "$1 ஜூன் $2")
      .replace(/\b(\d{1,2})(?:st|nd|rd|th)?[-\s/]+Jul(?:y)?[-\s/]+(\d{2,4})\b/gi, "$1 ஜூலை $2")
      .replace(/\b(\d{1,2})(?:st|nd|rd|th)?[-\s/]+Aug(?:ust)?[-\s/]+(\d{2,4})\b/gi, "$1 ஆகஸ்ட் $2")
      .replace(/\b(\d{1,2})(?:st|nd|rd|th)?[-\s/]+Sep(?:t(?:ember)?)?[-\s/]+(\d{2,4})\b/gi, "$1 செப்டம்பர் $2")
      .replace(/\b(\d{1,2})(?:st|nd|rd|th)?[-\s/]+Oct(?:ober)?[-\s/]+(\d{2,4})\b/gi, "$1 அக்டோபர் $2")
      .replace(/\b(\d{1,2})(?:st|nd|rd|th)?[-\s/]+Nov(?:ember)?[-\s/]+(\d{2,4})\b/gi, "$1 நவம்பர் $2")
      .replace(/\b(\d{1,2})(?:st|nd|rd|th)?[-\s/]+Dec(?:ember)?[-\s/]+(\d{2,4})\b/gi, "$1 டிசம்பர் $2")
      // Month + Day format: e.g. Nov 15 or November 15
      .replace(/\bJan(?:uary)?\s+(\d{1,2})(?:st|nd|rd|th)?\b/gi, "$1 ஜனவரி")
      .replace(/\bFeb(?:ruary)?\s+(\d{1,2})(?:st|nd|rd|th)?\b/gi, "$1 பிப்ரவரி")
      .replace(/\bMar(?:ch)?\s+(\d{1,2})(?:st|nd|rd|th)?\b/gi, "$1 மார்ச்")
      .replace(/\bApr(?:il)?\s+(\d{1,2})(?:st|nd|rd|th)?\b/gi, "$1 ஏப்ரல்")
      .replace(/\bMay\s+(\d{1,2})(?:st|nd|rd|th)?\b/gi, "$1 மே")
      .replace(/\bJun(?:e)?\s+(\d{1,2})(?:st|nd|rd|th)?\b/gi, "$1 ஜூன்")
      .replace(/\bJul(?:y)?\s+(\d{1,2})(?:st|nd|rd|th)?\b/gi, "$1 ஜூலை")
      .replace(/\bAug(?:ust)?\s+(\d{1,2})(?:st|nd|rd|th)?\b/gi, "$1 ஆகஸ்ட்")
      .replace(/\bSep(?:t(?:ember)?)?\s+(\d{1,2})(?:st|nd|rd|th)?\b/gi, "$1 செப்டம்பர்")
      .replace(/\bOct(?:ober)?\s+(\d{1,2})(?:st|nd|rd|th)?\b/gi, "$1 அக்டோபர்")
      .replace(/\bNov(?:ember)?\s+(\d{1,2})(?:st|nd|rd|th)?\b/gi, "$1 நவம்பர்")
      .replace(/\bDec(?:ember)?\s+(\d{1,2})(?:st|nd|rd|th)?\b/gi, "$1 டிசம்பர்")
      // Standalone full month names and abbreviations
      .replace(/\bJan(?:uary)?\.?\b/gi, "ஜனவரி")
      .replace(/\bFeb(?:ruary)?\.?\b/gi, "பிப்ரவரி")
      .replace(/\bMar(?:ch)?\.?\b/gi, "மார்ச்")
      .replace(/\bApr(?:il)?\.?\b/gi, "ஏப்ரல்")
      .replace(/\bMay\.?\b/gi, "மே")
      .replace(/\bJun(?:e)?\.?\b/gi, "ஜூன்")
      .replace(/\bJul(?:y)?\.?\b/gi, "ஜூலை")
      .replace(/\bAug(?:ust)?\.?\b/gi, "ஆகஸ்ட்")
      .replace(/\bSep(?:t(?:ember)?)?\.?\b/gi, "செப்டம்பர்")
      .replace(/\bOct(?:ober)?\.?\b/gi, "அக்டோபர்")
      .replace(/\bNov(?:ember)?\.?\b/gi, "நவம்பர்")
      .replace(/\bDec(?:ember)?\.?\b/gi, "டிசம்பர்")
      .replace(/[:;]/g, " ")
      .replace(/\//g, " அல்லது ")
      .replace(/[()]/g, ", ")
      .replace(/\s+/g, " ")
      .trim();
    return cleaned.substring(0, 800);
  }

  function sanitizeSpeechText(text, lang) {
    if (!text) return "";
    if (lang === "ta") {
      return sanitizeTamilTextForSpeech(text);
    }
    // Clean English speech for natural Edge TTS pronunciation
    let cleaned = text
      .replace(/https?:\/\/\S+/g, "")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/[*_#`~>]/g, "")
      .replace(/\|[^\n]+\|/g, "")
      .replace(/-{3,}/g, "")
      .replace(/₹\s*([\d,]+)\.\d+/g, "Rupees $1")
      .replace(/₹\s*([\d,]+)/g, "Rupees $1")
      .replace(/Rs\.?\s*([\d,]+)/gi, "Rupees $1")
      .replace(/%/g, " percent ")
      .replace(/&/g, " and ")
      .replace(/[:;]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    return cleaned.substring(0, 800);
  }

  function playSpeech(text, lang, btn = null, onEndedCallback = null, isManual = false) {
    if (isVoiceMuted && !isManual) {
      if (onEndedCallback) onEndedCallback();
      return;
    }

    if (btn && currentPlayingBtn === btn) {
      stopCurrentAudio();
      return;
    }

    stopCurrentAudio();
    const targetLang = lang || activeLang || "en";
    const cleanText = sanitizeSpeechText(text, targetLang);

    // High-Definition Neural Speech with Sentence-Level Pipelining
    const sentences = splitIntoSentences(cleanText);
    if (sentences.length === 0) return;

    if (btn) {
      btn.innerHTML = '<span class="mini-waveform"><span class="mbar"></span><span class="mbar"></span><span class="mbar"></span></span> ⏹️ Stop';
      btn.classList.add("playing");
      currentPlayingBtn = btn;
    }

    pipelineActive = true;
    let nextPreloadedAudio = null;

    function playSentenceIndex(index) {
      if (!pipelineActive || index >= sentences.length) {
        pipelineActive = false;
        isSpeaking = false;
        stopCurrentAudio();
        if (onEndedCallback) onEndedCallback();
        if (isCallModeActive) {
          if (callBanner) {
            callBanner.classList.remove("speaking", "thinking");
            callBanner.classList.add("listening");
          }
          if (callBannerText) callBannerText.textContent = "🎙️ உங்களைக் கேட்கிறது... (Listening to you...)";
          playListeningChime();
          setTimeout(() => {
            if (isCallModeActive && !isSpeaking && !isProcessingMessage) {
              startListening();
            }
          }, 380);
        }
        return;
      }

      const sText = sentences[index];
      const sUrl = `${apiBase}/api/v1/voice/tts?text=${encodeURIComponent(sText)}&language=${targetLang}`;
      
      const audioObj = nextPreloadedAudio || new Audio(sUrl);
      nextPreloadedAudio = null;
      currentPipelineAudio = audioObj;
      currentAudio = audioObj;

      // Pipeline pre-fetch: start buffering the NEXT sentence in the background while current is speaking!
      if (index + 1 < sentences.length) {
        const nextUrl = `${apiBase}/api/v1/voice/tts?text=${encodeURIComponent(sentences[index + 1])}&language=${targetLang}`;
        nextPreloadedAudio = new Audio(nextUrl);
        nextPreloadedAudio.preload = "auto";
      }

      let watchdogTimer = setTimeout(() => {
        if (!isSpeaking) {
          console.warn("HD Cloud voice buffering, switching to instant voice to avoid delay");
          playBrowserSpeech(cleanText, targetLang, btn, onEndedCallback);
        }
      }, 380);

      audioObj.onplay = () => {
        clearTimeout(watchdogTimer);
        isSpeaking = true;
        if (btn) btn.innerHTML = '<span class="mini-waveform"><span class="mbar"></span><span class="mbar"></span><span class="mbar"></span></span> ⏹️ Stop';
        if (isCallModeActive) {
          if (callBanner) {
            callBanner.classList.remove("listening", "thinking");
            callBanner.classList.add("speaking");
          }
          if (callBannerText) callBannerText.textContent = "🔊 AI பேசுகிறது... (AI Speaking...)";
        }
      };

      audioObj.onended = () => {
        clearTimeout(watchdogTimer);
        playSentenceIndex(index + 1);
      };

      audioObj.onerror = (err) => {
        clearTimeout(watchdogTimer);
        console.warn("Sentence pipeline error, falling back to instant speech:", err);
        playBrowserSpeech(cleanText, targetLang, btn, onEndedCallback);
      };

      audioObj.play().catch(playErr => {
        clearTimeout(watchdogTimer);
        console.warn("Audio play blocked, using browser fallback:", playErr);
        playBrowserSpeech(cleanText, targetLang, btn, onEndedCallback);
      });
    }

    playSentenceIndex(0);
  }

  function toggleSpeech(text, lang, btn = null) {
    playSpeech(text, lang, btn, null, true);
  }

  function playBrowserSpeech(text, lang, btn = null, onEndedCallback = null) {
    if (!window.speechSynthesis) {
      stopCurrentAudio();
      if (onEndedCallback) onEndedCallback();
      return;
    }
    window.speechSynthesis.cancel();
    try { if (window.speechSynthesis.paused) window.speechSynthesis.resume(); } catch (_) {}
    const cleanText = sanitizeTamilTextForSpeech(text);
    const utterance = new SpeechSynthesisUtterance(cleanText);
    utterance.lang = lang === "ta" ? "ta-IN" : "en-IN";
    utterance.rate = 1.15;

    if (lang === "ta") {
      const voices = window.speechSynthesis.getVoices();
      const taVoice = voices.find(v => (v.lang && v.lang.replace("_", "-").startsWith("ta")) || (v.name && (v.name.toLowerCase().includes("tamil") || v.name.toLowerCase().includes("heera") || v.name.toLowerCase().includes("valluvar"))));
      if (taVoice) utterance.voice = taVoice;
    }

    if (btn) {
      btn.innerHTML = '<span class="mini-waveform"><span class="mbar"></span><span class="mbar"></span><span class="mbar"></span></span> ⏹️ Stop';
      btn.classList.add("playing");
      currentPlayingBtn = btn;
    }

    utterance.onstart = () => {
      isSpeaking = true;
      if (isCallModeActive) {
        if (callBanner) {
          callBanner.classList.remove("listening", "thinking");
          callBanner.classList.add("speaking");
        }
        if (callBannerText) callBannerText.textContent = "🔊 AI பேசுகிறது... (AI Speaking...)";
      }
    };

    utterance.onend = () => {
      isSpeaking = false;
      stopCurrentAudio();
      if (onEndedCallback) onEndedCallback();
      if (isCallModeActive) {
        if (callBanner) {
          callBanner.classList.remove("speaking", "thinking");
          callBanner.classList.add("listening");
        }
        if (callBannerText) callBannerText.textContent = "🎙️ உங்களைக் கேட்கிறது... (Listening to you...)";
        playListeningChime();
        setTimeout(() => {
          if (isCallModeActive && !isSpeaking && !isProcessingMessage) {
            startListening();
          }
        }, 380);
      }
    };
    utterance.onerror = () => {
      isSpeaking = false;
      stopCurrentAudio();
      if (onEndedCallback) onEndedCallback();
    };
    window.speechSynthesis.speak(utterance);
  }

  // Execute website actions triggered by voice or text commands
  function executeWebsiteAction(action) {
    if (!action || !action.action_type) return;

    // 1. Dispatch custom DOM event for the host website
    try {
      window.dispatchEvent(new CustomEvent("chatbot:action", { detail: action }));
    } catch (_) {}

    // 2. Built-in website actions
    if (action.action_type === "show_latest_report") {
      const outCard = document.getElementById("outputCard");
      if (outCard) {
        outCard.style.display = "block";
        outCard.scrollIntoView({ behavior: "smooth", block: "start" });
        outCard.style.outline = "3px solid #2563eb";
        outCard.style.transition = "outline 0.4s ease";
        setTimeout(() => { outCard.style.outline = "none"; }, 3000);
      }
      if (typeof window.renderOutput === "function" && action.data) {
        window.renderOutput({ data: action.data });
      }
    } else if (action.action_type === "open_upload") {
      const fileInput = document.getElementById("fileInput");
      const dropZone = document.getElementById("dropZone");
      if (fileInput) fileInput.click();
      else if (dropZone) dropZone.click();
    } else if (action.action_type === "navigate") {
      if (action.target && action.target.startsWith("#")) {
        const targetEl = document.querySelector(action.target);
        if (targetEl) targetEl.scrollIntoView({ behavior: "smooth" });
      } else if (action.url && window.location.pathname !== action.url) {
        window.location.href = action.url;
      }
    }
  }

  // Send message
  function sendMessage(isVoice = false) {
    const text = userInput.value.trim();
    if (!text) return;
    userInput.value = "";
    sendMessageWithText(text, isVoice);
  }

  function sendMessageWithText(text, isVoice = false, existingPairId = null, existingUserGroup = null) {
    if (!sessionToken) {
      appendMessage("bot", activeLang === "ta"
        ? "இந்த அரட்டைக்கான அமர்வு அங்கீகாரம் இல்லை. தயவுசெய்து மீண்டும் உள்நுழையவும்."
        : "Chat session authorization is missing. Please sign in again so the host site can authorize the chatbot.");
      return;
    }
    if (typeof syncHostUserFromEnv === "function") syncHostUserFromEnv();
    unlockAudioPlayback();
    isProcessingMessage = true;
    if (isCallModeActive) {
      if (callBanner) {
        callBanner.classList.remove("speaking", "listening");
        callBanner.classList.add("thinking");
      }
      if (callBannerText) callBannerText.textContent = "⏳ சிந்திக்கிறது... (Thinking...)";
    }

    const pairId = existingPairId || ("pair_" + Date.now() + "_" + Math.random().toString(36).substring(2, 7));

    let userGroup = existingUserGroup;
    if (!userGroup) {
      const userRes = appendMessage("user", text, [], null, null, pairId);
      userGroup = userRes ? userRes.group : null;
    } else {
      userGroup.dataset.pairId = pairId;
    }

    const loadingGroup = document.createElement("div");
    loadingGroup.className = "msg-group bot";
    loadingGroup.dataset.pairId = pairId;
    const loadingDiv = document.createElement("div");
    loadingDiv.className = "msg bot";
    loadingDiv.textContent = activeLang === "ta" ? "சிந்திக்கிறது..." : "Thinking...";
    loadingGroup.appendChild(loadingDiv);
    msgList.appendChild(loadingGroup);
    msgList.scrollTop = msgList.scrollHeight;

    const cleanWebId = websiteId || "apex_portal";
    const cleanLang = (activeLang && String(activeLang).toLowerCase().startsWith("ta")) ? "ta" : "en";
    const cleanRole = (candidateRole || "user").toLowerCase();
    const finalUserId = candidateId != null ? String(candidateId) : null;
    const finalPkgId = packageId || (cleanRole === "admin" ? "pkg_admin_01" : "pkg_default_01");

    const packageQuestions = (Array.isArray(customPackageQuestions) && customPackageQuestions.length > 0)
      ? customPackageQuestions
      : (window.__CHATBOT_USER__ && Array.isArray(window.__CHATBOT_USER__.package_questions) && window.__CHATBOT_USER__.package_questions.length > 0)
      ? window.__CHATBOT_USER__.package_questions
      : (cleanRole === "admin"
          ? ["Show my recent orders", "What is total spend?"]
          : ["Show my recent orders", "What is total spend?"]);

    fetch(`${apiBase}/api/v1/chat/message`, {
      method: "POST",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        website_id: cleanWebId,
        message: text,
        user_id: finalUserId,
        role: cleanRole,
        package_id: finalPkgId,
        package_questions: packageQuestions,
        conversation_id: activeConvId || null,
        session_id: activeSessionId || null,
        language: cleanLang,
        is_voice: isVoice,
      }),
    })
      .then(async (r) => {
        if (!r.ok) {
          const errData = await r.json().catch(() => ({}));
          throw new Error(errData.detail || `HTTP ${r.status}`);
        }
        return r.json();
      })
      .then(data => {
        isProcessingMessage = false;
        loadingGroup.remove();
        activeConvId = data.conversation_id;
        storageKeys = getStorageKeys(candidateId);
        try { localStorage.setItem(storageKeys.convKey, activeConvId); } catch (_) {}
        try { localStorage.setItem("chat_active_conv_id", activeConvId); } catch (_) {}
        checkAndSyncHistoryVisibility();


        // Attach message_id to user message group for future delete/edit
        if (userGroup && data.message_id) {
          userGroup.dataset.messageId = data.message_id;
        }

        const msgRes = appendMessage("bot", data.reply, data.citations, data.action, data.message_id, pairId);

        // Execute website action if command detected
        if (data.action) {
          executeWebsiteAction(data.action);
        }

        // Auto-speak reply if voice is not muted and message was from voice input
        if (!isVoiceMuted && isVoice && msgRes && msgRes.speakBtn) {
          const replyLang = data.language || activeLang || "en";
          playSpeech(data.reply, replyLang, msgRes.speakBtn, null, false);
        }

        if (data.escalate_to_human) {
          loadAndOpenTawkTo(data.tawk_property_id, data.tawk_widget_id, data.tawk_direct_url);
        }
      })
      .catch((err) => {
        console.error("[UniversalChatbot] Chat message error:", err);
        isProcessingMessage = false;
        loadingGroup.remove();
        appendMessage("bot", activeLang === "ta" ? "சேவையகப் பிழை ஏற்பட்டது. மீண்டும் முயற்சிக்கவும்." : "Server error. Please try again.");
      });
  }

  sendBtn.onclick = () => sendMessage(false);
  userInput.onkeydown = (e) => { if (e.key === "Enter") sendMessage(false); };

  // File Upload Handling
  attachBtn.onclick = () => filePicker.click();
  filePicker.onchange = () => {
    const file = filePicker.files[0];
    if (!file) return;

    const uploadingNote = document.createElement("div");
    uploadingNote.className = "msg system-note";
    uploadingNote.textContent = `⏳ Uploading & indexing '${file.name}'...`;
    msgList.appendChild(uploadingNote);
    msgList.scrollTop = msgList.scrollHeight;

    const formData = new FormData();
    formData.append("file", file);
    formData.append("website_id", websiteId);
    if (activeConvId) formData.append("conversation_id", activeConvId);
    formData.append("session_id", activeSessionId);

    fetch(`${apiBase}/api/v1/documents/upload`, {
      headers: authHeaders(),
      method: "POST",
      body: formData,
    })
      .then(r => r.json())
      .then(res => {
        uploadingNote.remove();
        appendMessage(
          "system-note",
          activeLang === "ta"
            ? `📄 '${file.name}' ஆவணம் இணைக்கப்பட்டது (${res.chunk_count} பிரிவுகள்). இப்போது நீங்கள் இதைப் பற்றிக் கேட்கலாம்!`
            : `📄 Attached '${file.name}' (${res.chunk_count} chunks indexed). You can now ask questions about it!`
        );
      })
      .catch(() => {
        uploadingNote.remove();
        appendMessage("system-note", "❌ File upload failed.");
      });

    filePicker.value = "";
  };

  // Microphone Voice Input (High-Precision STT)
  function startListening() {
    if (!recognition) return;
    if (micBtn.classList.contains("recording")) return;
    stopCurrentAudio();

    // Pre-warm Edge-TTS connection and backend caches on mic open for zero latency
    try {
      fetch(`${apiBase}/api/v1/voice/warmup`, { method: "POST" }).catch(() => {});
    } catch (_) {}

    recognition.lang = (activeLang === "ta") ? "ta-IN" : "en-US";
    userInput.value = "";
    userInput.placeholder = (activeLang === "ta")
      ? "🎙️ தமிழில் பேசவும்... கேட்கிறேன்..."
      : "🎙️ Listening... Speak your question in English...";
    micBtn.classList.add("recording");
    if (isCallModeActive) {
      if (callBanner) {
        callBanner.classList.remove("speaking", "thinking");
        callBanner.classList.add("listening");
      }
      if (callBannerText) {
        callBannerText.textContent = (activeLang === "ta")
          ? "🎙️ உங்களைக் கேட்கிறது... (Listening to you...)"
          : "🎙️ Listening to you... Speak now";
      }
    }
    try {
      recognition.start();
    } catch (err) {
      console.warn("Recognition start note:", err);
      micBtn.classList.remove("recording");
    }
  }

  if (SpeechRecognition) {
    recognition = new SpeechRecognition();
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;

    recognition.onresult = (e) => {
      let interim = "";
      let final = "";
      for (let i = e.resultIndex; i < e.results.length; ++i) {
        if (e.results[i].isFinal) {
          final += e.results[i][0].transcript;
        } else {
          interim += e.results[i][0].transcript;
        }
      }

      if (final) {
        userInput.value = final;
        micBtn.classList.remove("recording");
        userInput.placeholder = (activeLang === "ta") ? "உங்கள் கேள்வியைக் கேளுங்கள்..." : "Type your message or question...";
        if (isCallModeActive) {
          if (callBanner) callBanner.classList.remove("listening");
          if (callBannerText) {
            callBannerText.textContent = (activeLang === "ta") ? "⏳ சிந்திக்கிறது... (Thinking...)" : "⏳ Thinking...";
          }
        }
        sendMessage(true);
      } else if (interim) {
        userInput.value = interim;
        if (isCallModeActive && callBannerText) {
          callBannerText.textContent = `🎙️ "${interim}"...`;
        }
      }
    };

    recognition.onerror = (e) => {
      micBtn.classList.remove("recording");
      console.warn("Speech recognition error:", e.error);
      if (e.error === "no-speech") {
        if (isCallModeActive && !isSpeaking && !isProcessingMessage) {
          if (callBannerText) {
            callBannerText.textContent = (activeLang === "ta") ? "🎙️ மீண்டும் பேசவும்... (Listening...)" : "🎙️ Listening... Please speak...";
          }
          setTimeout(() => {
            if (isCallModeActive && !isSpeaking && !isProcessingMessage && !micBtn.classList.contains("recording")) {
              startListening();
            }
          }, 1200);
          return;
        }
        userInput.placeholder = (activeLang === "ta") ? "பேச்சு கேட்கவில்லை, மீண்டும் பேசவும்..." : "No speech detected, please speak again...";
        setTimeout(() => {
          userInput.placeholder = (activeLang === "ta") ? "உங்கள் கேள்வியைக் கேளுங்கள்..." : "Type your message or question...";
        }, 3000);
      } else if (e.error === "not-allowed" || e.error === "service-not-allowed") {
        if (isCallModeActive) endCallMode();
        appendMessage("system-note", "⚠️ Microphone permission denied. Please allow microphone access in your browser settings (look for the lock/tune icon in the address bar).");
      } else if (e.error === "network") {
        if (isCallModeActive) endCallMode();
        appendMessage("system-note", "⚠️ Speech recognition service unreachable. Please check internet access or type your question.");
      } else {
        userInput.placeholder = (activeLang === "ta") ? "உங்கள் கேள்வியைக் கேளுங்கள்..." : "Type your message or question...";
      }
    };

    recognition.onend = () => {
      micBtn.classList.remove("recording");
      if (!userInput.value.trim()) {
        userInput.placeholder = (activeLang === "ta") ? "உங்கள் கேள்வியைக் கேளுங்கள்..." : "Type your message or question...";
      }
      if (isCallModeActive && !isSpeaking && !isProcessingMessage) {
        setTimeout(() => {
          if (isCallModeActive && !isSpeaking && !isProcessingMessage && !micBtn.classList.contains("recording")) {
            startListening();
          }
        }, 1200);
      }
    };

    micBtn.onclick = () => {
      unlockAudioPlayback();
      if (isSpeaking) {
        stopCurrentAudio();
      }
      if (micBtn.classList.contains("recording")) {
        try { recognition.stop(); } catch (_) {}
        micBtn.classList.remove("recording");
        return;
      }
      startListening();
    };
  } else {
    micBtn.onclick = () => {
      appendMessage("system-note", "⚠️ Voice recognition requires Google Chrome, Microsoft Edge, or Safari over localhost or HTTPS.");
    };
  }

  // Dynamic Tawk.to Live Support Loader & Opener
  function loadAndOpenTawkTo(propertyId, widgetId, directUrl) {
    const propId = propertyId || widgetConfig.tawk_to_property_id || "6afff70e6c90d43c92f4c111";
    const widId = widgetId || widgetConfig.tawk_to_widget_id || "1k7rtq4pg";
    const chatUrl = directUrl || `https://tawk.to/chat/${propId}/${widId}`;

    // Switch support bar to active controls
    if (tawkActiveControls) tawkActiveControls.style.display = "inline-flex";
    if (supportText) supportText.style.display = "none";

    // Restore visibility if previously hidden
    document.querySelectorAll('iframe[src*="tawk.to"], div[id*="tawk"], div[class*="tawk"]').forEach(el => {
      try {
        el.style.removeProperty("display");
      } catch (_) {
        el.style.display = "";
      }
    });

    // 1. Prepare Tawk.to API callbacks & prevent overlapping when minimized
    window.Tawk_API = window.Tawk_API || {};
    window.Tawk_LoadStart = new Date();

    // When user minimizes Tawk chat, hide widget completely so it NEVER covers our chatbot!
    window.Tawk_API.onChatMinimized = function () {
      try {
        if (typeof window.Tawk_API.hideWidget === "function") {
          window.Tawk_API.hideWidget();
        }
      } catch (_) {}
    };

    window.Tawk_API.onLoad = function () {
      try {
        if (typeof window.Tawk_API.showWidget === "function") {
          window.Tawk_API.showWidget();
        }
        if (typeof window.Tawk_API.maximize === "function") {
          window.Tawk_API.maximize();
        }
      } catch (_) {}
    };

    // If already loaded, show and maximize immediately
    if (typeof window.Tawk_API.showWidget === "function") {
      try {
        window.Tawk_API.showWidget();
        if (typeof window.Tawk_API.maximize === "function") {
          window.Tawk_API.maximize();
        }
        return;
      } catch (_) {}
    }

    // 2. Dynamically inject Tawk.to script into document if not already loaded
    const scriptSelector = `script[src*="tawk.to/${propId}"]`;
    if (!document.querySelector(scriptSelector)) {
      const s1 = document.createElement("script");
      s1.async = true;
      s1.src = `https://embed.tawk.to/${propId}/${widId}`;
      s1.charset = "UTF-8";
      s1.setAttribute("crossorigin", "*");
      document.head.appendChild(s1);
    }
  }

  // Tawk.to human agent handoff button
  humanAgentBtn.onclick = () => {
    loadAndOpenTawkTo(widgetConfig.tawk_to_property_id, widgetConfig.tawk_to_widget_id);
    userInput.value = activeLang === "ta" ? "வாடிக்கையாளர் சேவை முகவரிடம் பேச வேண்டும்" : "I want to talk to human support";
    sendMessage();
  };

  // Always initialize with a fresh new chat session on startup / user load
  resetConversation(true);
  checkAndSyncHistoryVisibility();

  // Expose global controller for host application testing & role switching
  window.UniversalChatbot = {
    setProject: function (newProjId) {
      if (!newProjId) return;
      websiteId = newProjId;
      resetConversation(true);
      checkAndSyncHistoryVisibility();
      loadRoleSuggestions();
    },
    setUser: function (userObj) {
      if (userObj && (userObj.session_token || userObj.chat_token)) sessionToken = String(userObj.session_token || userObj.chat_token);
      unlockAudioPlayback();
      if (!userObj) {
        window.UniversalChatbot.logout();
        return;
      }
      if (userObj.project_id || userObj.projectId || userObj.website_id) {
        websiteId = userObj.project_id || userObj.projectId || userObj.website_id;
      }
      // Prioritize explicit userId / user_id over numeric auto-increment database id
      const newUid = userObj.userId || userObj.user_id || userObj.candidate_id || userObj.candidateId || userObj.email || userObj.id;
      if (!newUid) {
        window.UniversalChatbot.logout();
        return;
      }
      const newRole = (userObj.role || "user").toLowerCase();
      const newPkg = userObj.packageId || userObj.package_id || userObj.package || packageId || "pkg_default_01";
      candidateName = userObj.name || userObj.fullName || userObj.userName || String(newUid);
      candidateEmail = userObj.email || userObj.userEmail || (String(newUid).includes("@") ? String(newUid) : null);
      customPackageQuestions = (Array.isArray(userObj.package_questions) && userObj.package_questions.length > 0)
        ? userObj.package_questions
        : null;

      candidateId = String(newUid);
      candidateRole = newRole;
      packageId = newPkg;
      storageKeys = getStorageKeys(candidateId);
      try { localStorage.setItem(storageKeys.lastUserKey, candidateId); } catch (_) {}

      // Reset messages and session context for strict user data isolation
      if (typeof closeHistoryView === "function") closeHistoryView();
      if (historyList) historyList.innerHTML = "";
      resetConversation(true);
      initUserSession(true);

      // Record candidate profile in MongoDB collections (both apex_portal_users AND project_apex_portal_db.users)
      try {
        fetch(`${apiBase}/api/v1/chatbot-admin/login-session`, {
          method: "POST",
          headers: authHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({
            project_id: websiteId || "site_demo",
            role: candidateRole,
            candidate_id: candidateId,
            candidate_name: candidateName,
            candidate_email: candidateEmail,
          }),
        }).catch(() => {});
      } catch (_) {}
    },
    setSessionToken: function (token) {
      sessionToken = token ? String(token) : null;
      refreshSessionTokenFromGlobals();
      resetConversation(true);
      checkAndSyncHistoryVisibility();
      loadRoleSuggestions();
    },
    setRole: function (role, id = null, name = null, pkgId = null) {
      window.UniversalChatbot.setUser({
        user_id: id,
        role: role,
        name: name,
        package_id: pkgId,
      });
    },
    logout: function () {
      unlockAudioPlayback();
      candidateId = null;
      candidateRole = "user";
      candidateName = null;
      candidateEmail = null;
      customPackageQuestions = null;
      lastObservedUser = null;
      activeSessionId = "sess_" + Math.random().toString(36).substring(2, 10);
      storageKeys = getStorageKeys(null);
      try { localStorage.removeItem(storageKeys.lastUserKey); } catch (_) {}
      try { localStorage.setItem(storageKeys.sessKey, activeSessionId); } catch (_) {}
      try {
        for (let i = sessionStorage.length - 1; i >= 0; i--) {
          const k = sessionStorage.key(i);
          if (k && k.startsWith(`chatbot_recent_actions_${websiteId}_`)) {
            sessionStorage.removeItem(k);
          }
        }
      } catch (_) {}

      if (typeof closeHistoryView === "function") closeHistoryView();
      if (historyList) historyList.innerHTML = "";
      resetConversation(true);
      checkAndSyncHistoryVisibility();
      loadRoleSuggestions();
    },
    resetSession: function () {
      unlockAudioPlayback();
      resetConversation(true);
      checkAndSyncHistoryVisibility();
    },
    newChat: function () {
      unlockAudioPlayback();
      resetConversation(true);
      checkAndSyncHistoryVisibility();
      speakWelcomeGreeting();
    },
    removeTawkTo: function () {
      removeTawkTo(true);
    },
    hideTawkTo: function () {
      removeTawkTo(false);
    },
    showTawkTo: function () {
      loadAndOpenTawkTo();
    },
    getRole: function () {
      return candidateRole;
    },
    getUserId: function () {
      return candidateId;
    },
    open: function () {
      unlockAudioPlayback();
      chatWin.classList.add("open");
      userInput.focus();
      speakWelcomeGreeting();
      initUserSession();
    },
    close: function () {
      chatWin.classList.remove("open");
    },
    muteVoice: function () {
      isVoiceMuted = true;
      try { localStorage.setItem("chat_voice_muted", "true"); } catch (_) {}
      stopCurrentAudio();
      updateMuteUI();
    },
    unmuteVoice: function () {
      isVoiceMuted = false;
      try { localStorage.setItem("chat_voice_muted", "false"); } catch (_) {}
      updateMuteUI();
    },
    toggleVoiceMute: function () {
      toggleMute();
      return isVoiceMuted;
    },
    isVoiceMuted: function () {
      return isVoiceMuted;
    },
  };

  // Storage and Custom Event Listeners for logout / user change in Single Page Applications
  window.addEventListener("storage", function (e) {
    if (e.key === "user_id" || e.key === "userId" || e.key === "user" || e.key === "token" || e.key === "auth" || e.key === "currentUser") {
      syncHostUserFromEnv();
    }
  });
  window.addEventListener("chatbot:logout", () => window.UniversalChatbot.logout());
  window.addEventListener("user-logout", () => window.UniversalChatbot.logout());
  window.addEventListener("auth:logout", () => window.UniversalChatbot.logout());
  window.addEventListener("chatbot:setUser", (e) => {
    if (e && e.detail) window.UniversalChatbot.setUser(e.detail);
  });
  window.addEventListener("chatbot:user-changed", (e) => {
    if (e && e.detail) window.UniversalChatbot.setUser(e.detail);
  });

  // Watcher to automatically detect when host SPA (React/Next/Clerk/NextAuth) logs out or switches accounts
  let lastObservedUser = candidateId;
  let _nextAuthProbeDone = false;
  let _nextAuthCachedUser = null;

  function _probeNextAuthSessionOnce() {
    if (_nextAuthProbeDone) return;
    _nextAuthProbeDone = true;
    try {
      const hasNextAuthHint = /next-auth|authjs/i.test(document.cookie || "") || !!document.getElementById("__NEXT_DATA__");
      if (!hasNextAuthHint) return;
      const fetchFn = window.__chatbotOrigFetch || window.fetch;
      if (typeof fetchFn !== "function") return;
      fetchFn("/api/auth/session", { credentials: "include" })
        .then(r => (r && r.ok ? r.json() : null))
        .then(sess => {
          if (sess && sess.user && (sess.user.id || sess.user.email)) {
            _nextAuthCachedUser = sess.user;
            syncHostUserFromEnv();
          }
        })
        .catch(() => {});
    } catch (_) {}
  }

  function syncHostUserFromEnv() {
    refreshSessionTokenFromGlobals();
    let detectedUid = null;
    let detectedRole = candidateRole || "user";
    let detectedPkg = packageId;
    let detectedName = null;
    let detectedEmail = null;
    let detectedPkgQuestions = null;

    // 1. Check script attributes
    const scriptEl = document.querySelector("script[src*='widget.js'], script[data-project-id], script#chatbot-widget");
    if (scriptEl && scriptEl.getAttribute) {
      const attrUid = scriptEl.getAttribute("data-user-id") || scriptEl.getAttribute("data-candidate-id");
      if (attrUid) detectedUid = attrUid;
      const attrRole = scriptEl.getAttribute("data-role");
      if (attrRole) detectedRole = attrRole.toLowerCase();
    }

    // 2. Check URL parameters
    const currentUrlParams = new URLSearchParams(window.location.search);
    if (!detectedUid && currentUrlParams.get("user_id")) {
      detectedUid = currentUrlParams.get("user_id");
    }

    // 3. Check window globals (explicit host-provided globals + Clerk / NextAuth)
    if (!detectedUid && window.__CHATBOT_USER__) {
      detectedUid = window.__CHATBOT_USER__.user_id || window.__CHATBOT_USER__.userId || window.__CHATBOT_USER__.id || window.__CHATBOT_USER__.email;
      if (detectedUid) detectedUid = String(detectedUid);
      if (window.__CHATBOT_USER__.role) detectedRole = String(window.__CHATBOT_USER__.role).toLowerCase();
      if (window.__CHATBOT_USER__.package_id) detectedPkg = String(window.__CHATBOT_USER__.package_id);
      if (window.__CHATBOT_USER__.website_id) websiteId = String(window.__CHATBOT_USER__.website_id);
      detectedName = window.__CHATBOT_USER__.name || null;
      detectedEmail = window.__CHATBOT_USER__.email || null;
      detectedPkgQuestions = window.__CHATBOT_USER__.package_questions || null;
    }
    if (!detectedUid && window.UniversalChatbotUser) {
      detectedUid = window.UniversalChatbotUser.user_id || window.UniversalChatbotUser.id;
      if (window.UniversalChatbotUser.role) detectedRole = window.UniversalChatbotUser.role.toLowerCase();
      detectedName = window.UniversalChatbotUser.name || null;
      detectedEmail = window.UniversalChatbotUser.email || null;
    }
    if (!detectedUid && window.currentUser && typeof window.currentUser === "object") {
      detectedUid = window.currentUser.id || window.currentUser.user_id || window.currentUser.userId || window.currentUser.email;
      detectedName = window.currentUser.name || null;
      detectedEmail = window.currentUser.email || null;
    }
    if (!detectedUid && window.Clerk && window.Clerk.user) {
      const cu = window.Clerk.user;
      const cEmail = (cu.primaryEmailAddress && cu.primaryEmailAddress.emailAddress) || (Array.isArray(cu.emailAddresses) && cu.emailAddresses[0] && cu.emailAddresses[0].emailAddress) || null;
      detectedUid = cu.id || cEmail;
      detectedName = cu.fullName || cu.firstName || cEmail || null;
      detectedEmail = cEmail;
      if (cu.publicMetadata && cu.publicMetadata.role) detectedRole = String(cu.publicMetadata.role).toLowerCase();
    }
    if (!detectedUid && _nextAuthCachedUser) {
      detectedUid = String(_nextAuthCachedUser.id || _nextAuthCachedUser.user_id || _nextAuthCachedUser.email);
      detectedName = _nextAuthCachedUser.name || null;
      detectedEmail = _nextAuthCachedUser.email || null;
      if (_nextAuthCachedUser.role) detectedRole = String(_nextAuthCachedUser.role).toLowerCase();
    }

    // 4. Check localStorage & sessionStorage (skip if Clerk is present and signed out, and ignore internal Clerk keys)
    const clerkSignedOut = Boolean(window.Clerk && !window.Clerk.user);
    if (!detectedUid && !clerkSignedOut) {
      const _decodeJwtPayload = (tok) => {
        if (!tok || typeof tok !== "string") return null;
        const cleanTok = tok.replace(/^Bearer\s+/i, "").trim();
        const parts = cleanTok.split(".");
        if (parts.length !== 3 || !parts[0].startsWith("eyJ")) return null;
        try {
          const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
          const jsonStr = decodeURIComponent(escape(atob(b64)));
          const obj = JSON.parse(jsonStr);
          return (obj && typeof obj === "object") ? obj : null;
        } catch (_) {
          try {
            const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
            return JSON.parse(atob(b64));
          } catch (__) {
            return null;
          }
        }
      };

      const _extractFromCandidateObj = (rawObj) => {
        if (!rawObj || typeof rawObj !== "object") return null;
        const obj = (rawObj.user && typeof rawObj.user === "object")
          ? rawObj.user
          : (rawObj.data && typeof rawObj.data === "object" && (rawObj.data.user_id || rawObj.data.userId || rawObj.data.id || rawObj.data.email))
          ? rawObj.data
          : (rawObj.account && typeof rawObj.account === "object")
          ? rawObj.account
          : rawObj;
        const uid = obj.user_id || obj.userId || obj.candidate_id || obj.candidateId || obj.uid || obj.id || obj.sub || obj.email;
        if (!uid) return null;
        return {
          uid: String(uid),
          role: (obj.role || (Array.isArray(obj.roles) ? obj.roles[0] : null) || obj.user_role || "").toString().toLowerCase() || null,
          pkg: (obj.packageId || obj.package_id || obj.package || "").toString() || null,
          name: obj.name || obj.displayName || obj.fullName || obj.userName || null,
          email: obj.email || obj.userEmail || null,
          package_questions: Array.isArray(obj.package_questions) ? obj.package_questions : null,
        };
      };

      const _scanStorage = (store) => {
        if (!store) return null;
        try {
          const directUid = store.getItem("user_id") || store.getItem("userId");
          if (directUid) return { uid: String(directUid), role: (store.getItem("role") || store.getItem("user_role") || "").toLowerCase() || null };

          const priorityKeys = ["apex_current_user", "currentUser", "user", "auth", "loggedInUser", "profile", "account", "userInfo", "session"];
          const seen = new Set();
          const allKeys = [...priorityKeys];
          for (let i = 0; i < store.length; i++) {
            const k = store.key(i);
            if (k && !priorityKeys.includes(k)) allKeys.push(k);
          }

          for (const key of allKeys) {
            if (!key || seen.has(key)) continue;
            seen.add(key);
            if (/^(chat_|chatbot_|__clerk|clerk)/i.test(key)) continue;
            const rawVal = store.getItem(key);
            if (!rawVal) continue;
            const trimmed = rawVal.trim();

            if (trimmed.startsWith("{")) {
              try {
                const parsed = JSON.parse(trimmed);
                const found = _extractFromCandidateObj(parsed);
                if (found) return found;
              } catch (_) {}
            } else if (/^(?:Bearer\s+)?eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/i.test(trimmed)) {
              const jwtObj = _decodeJwtPayload(trimmed);
              const found = _extractFromCandidateObj(jwtObj);
              if (found) return found;
            }
          }
        } catch (_) {}
        return null;
      };

      const foundUser = _scanStorage(window.localStorage) || _scanStorage(window.sessionStorage);
      if (foundUser) {
        detectedUid = foundUser.uid;
        if (foundUser.role) detectedRole = foundUser.role;
        if (foundUser.pkg) detectedPkg = foundUser.pkg;
        detectedName = foundUser.name || null;
        detectedEmail = foundUser.email || null;
        detectedPkgQuestions = foundUser.package_questions || null;
      } else {
        _probeNextAuthSessionOnce();
      }
    }

    // If observed user changed (e.g. from guest/old user to new Google user, or logout)
    if (detectedUid !== lastObservedUser) {
      lastObservedUser = detectedUid;
      if (detectedUid) {
        window.UniversalChatbot.setUser({
          user_id: detectedUid,
          role: detectedRole,
          package_id: detectedPkg,
          name: detectedName,
          email: detectedEmail,
          package_questions: detectedPkgQuestions,
        });
      } else {
        window.UniversalChatbot.logout();
      }
    }
  }

  // Passive client-side activity & API action observer (zero host code changes required)
  const SENSITIVE_KEY_RE = /(password|pass|pwd|secret|token|auth|api_?key|cvv|card|pin|otp|ssn)/i;

  function _sanitizeActionData(obj, depth = 0) {
    if (depth > 2 || obj == null) return null;
    if (typeof obj === "string") return obj.length > 160 ? obj.slice(0, 160) + "..." : obj;
    if (typeof obj === "number" || typeof obj === "boolean") return obj;
    if (Array.isArray(obj)) return obj.slice(0, 5).map(x => _sanitizeActionData(x, depth + 1));
    if (typeof obj === "object") {
      const clean = {};
      let count = 0;
      for (const k of Object.keys(obj)) {
        if (count >= 12) break;
        if (SENSITIVE_KEY_RE.test(k)) continue;
        clean[k] = _sanitizeActionData(obj[k], depth + 1);
        count++;
      }
      return clean;
    }
    return null;
  }

  function _getActionStorageKey() {
    return `chatbot_recent_actions_${websiteId}_${candidateId || "guest"}`;
  }

  function getRecentUserActions() {
    try {
      const raw = sessionStorage.getItem(_getActionStorageKey());
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  function _recordUserAction(method, urlStr, reqData, resData) {
    try {
      const parsedUrl = new URL(urlStr, window.location.href);
      if (
        parsedUrl.origin === apiBase ||
        /tawk\.to|clerk\.|accounts\.dev|googleapis\.com|sentry\.io|google-analytics/i.test(parsedUrl.hostname) ||
        /\/v1\/client\/sessions|\/tokens|_rsc=/i.test(parsedUrl.pathname + parsedUrl.search)
      ) return;
      const summary = _sanitizeActionData(resData) || _sanitizeActionData(reqData) || {};
      const entry = {
        method: String(method || "POST").toUpperCase(),
        path: parsedUrl.pathname,
        page_title: document.title || "",
        user_id: candidateId || null,
        role: candidateRole || "user",
        summary,
        timestamp: new Date().toISOString(),
      };
      const list = getRecentUserActions();
      list.push(entry);
      const trimmed = list.slice(-20);
      try { sessionStorage.setItem(_getActionStorageKey(), JSON.stringify(trimmed)); } catch (_) {}

      // Persist activity log to this project's MongoDB (project_<website_id>_db.activity_logs)
      if (typeof window.__chatbotOrigFetch === "function") {
        window.__chatbotOrigFetch(`${apiBase}/api/v1/projects/${encodeURIComponent(websiteId)}/tables/activity_logs`, {
          method: "POST",
          headers: authHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify(entry),
          keepalive: true,
        }).catch(() => {});
      }
    } catch (_) {}
  }

  function installActivityObserver() {
    if (typeof window.fetch === "function" && !window.__chatbotFetchWrapped) {
      window.__chatbotFetchWrapped = true;
      window.__chatbotOrigFetch = window.fetch.bind(window);
      window.fetch = function (input, init) {
        const urlStr = typeof input === "string" ? input : (input && input.url ? input.url : "");
        const method = ((init && init.method) || (input && input.method) || "GET").toUpperCase();
        let reqBody = null;
        if (init && typeof init.body === "string" && init.body.trim().startsWith("{")) {
          try { reqBody = JSON.parse(init.body); } catch (_) {}
        }
        const p = window.__chatbotOrigFetch(input, init);
        if (["POST", "PUT", "PATCH", "DELETE"].includes(method) && urlStr && !urlStr.startsWith(apiBase)) {
          p.then(resp => {
            if (resp && resp.ok) {
              resp.clone().json().then(resJson => {
                _recordUserAction(method, urlStr, reqBody, resJson);
              }).catch(() => {
                _recordUserAction(method, urlStr, reqBody, null);
              });
            }
          }).catch(() => {});
        }
        return p;
      };
    }

    if (typeof XMLHttpRequest !== "undefined" && !window.__chatbotXhrWrapped) {
      window.__chatbotXhrWrapped = true;
      const origOpen = XMLHttpRequest.prototype.open;
      const origSend = XMLHttpRequest.prototype.send;
      XMLHttpRequest.prototype.open = function (method, url) {
        this.__cbMethod = String(method || "GET").toUpperCase();
        this.__cbUrl = String(url || "");
        return origOpen.apply(this, arguments);
      };
      XMLHttpRequest.prototype.send = function (body) {
        let reqBody = null;
        if (typeof body === "string" && body.trim().startsWith("{")) {
          try { reqBody = JSON.parse(body); } catch (_) {}
        }
        if (["POST", "PUT", "PATCH", "DELETE"].includes(this.__cbMethod) && this.__cbUrl && !this.__cbUrl.startsWith(apiBase)) {
          this.addEventListener("load", () => {
            if (this.status >= 200 && this.status < 300) {
              let resJson = null;
              try { resJson = JSON.parse(this.responseText); } catch (_) {}
              _recordUserAction(this.__cbMethod, this.__cbUrl, reqBody, resJson);
            }
          });
        }
        return origSend.apply(this, arguments);
      };
    }
  }

  installActivityObserver();
  setInterval(syncHostUserFromEnv, 800);
})();
