(function () {
    const vscode = acquireVsCodeApi();

    // State
    let mode = 'ask';
    let models = [];
    let files = [];
    let dirs = [];
    let mentionState = { active: false, query: '', startPos: 0, selectedIdx: 0, items: [] };
    let promptQueue = [];
    let isProcessing = false;
    let currentMsgId = null;
    const codeRegistry = new Map();
    const opsRegistry = new Map(); // msgId -> { ops, previews, applied: Set(opId), rejected: Set(opId) }
    const previewRequestMap = new Map(); // requestId -> msgId
    const requestRegistry = new Map(); // msgId -> { prompt, mode, model, context }

    // Elements
    const chatArea = document.getElementById('chat-area');
    const chatInput = document.getElementById('chat-input');
    const sendBtn = document.getElementById('send-btn');
    const stopBtn = document.getElementById('stop-btn');
    const modelSelect = document.getElementById('model-select');
    const modeAskBtn = document.getElementById('mode-ask');
    const modeAgentBtn = document.getElementById('mode-agent');
    const modeIndicator = document.getElementById('mode-indicator');
    const mentionPopup = document.getElementById('mention-popup');
    const mentionList = document.getElementById('mention-list');
    const attachOpenBtn = document.getElementById('attach-open-btn');
    const attachTreeBtn = document.getElementById('attach-tree-btn');
    const attachStatus = document.getElementById('attach-status');
    let attachedContext = '';
    let attachedContextLabel = '';
    let autoApply = false;

    // ========== INIT ==========
    // Cleanup: We no longer restore chat HTML from prevState to ensure a fresh session on Window Reload.
    // However, retainContextWhenHidden is active in extension.js to keep history during tab switches.
    const prevState = vscode.getState();
    if (prevState && prevState.codeRegistry) {
        Object.entries(prevState.codeRegistry).forEach(([k, v]) => codeRegistry.set(k, v));
    }
    
    vscode.postMessage({ type: 'init' });
    vscode.postMessage({ type: 'get-models' });
    vscode.postMessage({ type: 'list-files' });
    vscode.postMessage({ type: 'list-dirs' });

    // ========== MESSAGE HANDLER ==========
    window.addEventListener('message', event => {
        const msg = event.data;
        switch (msg.type) {
            case 'init-data':
                autoApply = !!msg.autoApply;
                break;
            case 'models-loaded':
                models = msg.data;
                updateModelDropdown(msg.default);
                break;
            case 'files-listed': files = msg.data; break;
            case 'dirs-listed': dirs = msg.data; break;
            case 'ai-chunk':
                appendAIChunk(msg.chunk, msg.id);
                break;
            case 'ai-response':
                renderAIResponse(msg.data, msg.id);
                finishProcessing();
                break;
            case 'reasoning-step':
                updateReasoningStep(msg.step, msg.id);
                break;
            case 'ai-error':
                renderAIError(msg.message, msg.id);
                finishProcessing();
                break;
            case 'change-applied':
                addAppliedMessage(msg.path, msg.editId);
                break;
            case 'undo-complete':
                addSystemMessage(`↩️ Undone: ${msg.path || msg.editId}`);
                break;
            case 'ops-preview':
                handleOpsPreview(msg);
                break;
            case 'ops-applied':
                handleOpsApplied(msg);
                break;
            case 'op-undone':
                handleOpUndone(msg);
                break;
            case 'ops-undone':
                handleOpsUndone(msg);
                break;
            case 'open-files-context':
                if (msg.context) {
                    attachedContext = msg.context;
                    attachedContextLabel = 'Open files attached';
                    addSystemMessage('📎 Attached open files as context for next request.');
                    updateAttachStatus();
                } else {
                    addSystemMessage(`❌ Failed to attach open files: ${escapeHtml(msg.error || 'no context')}`);
                }
                break;
            case 'folder-tree-context':
                if (msg.context) {
                    attachedContext = msg.context;
                    attachedContextLabel = 'Folder tree attached';
                    addSystemMessage('📎 Attached folder tree as context for next request.');
                    updateAttachStatus();
                } else {
                    addSystemMessage(`❌ Failed to attach folder tree: ${escapeHtml(msg.error || 'no context')}`);
                }
                break;
        }
    });

    // ========== MODE LOGIC ==========
    function setMode(m) {
        mode = m;
        modeAskBtn.classList.toggle('active', m === 'ask');
        modeAgentBtn.classList.toggle('active', m === 'agent');
        
        if (modeIndicator) {
            modeIndicator.textContent = m.toUpperCase();
            modeIndicator.className = `mode-indicator ${m}`;
        }
        // Keep ARIA state correct
        if (modeAskBtn) modeAskBtn.setAttribute('aria-selected', m === 'ask' ? 'true' : 'false');
        if (modeAgentBtn) modeAgentBtn.setAttribute('aria-selected', m === 'agent' ? 'true' : 'false');
    }
    modeAskBtn.onclick = () => setMode('ask');
    modeAgentBtn.onclick = () => setMode('agent');

    if (attachOpenBtn) attachOpenBtn.onclick = () => vscode.postMessage({ type: 'get-open-files-context' });
    if (attachTreeBtn) attachTreeBtn.onclick = () => vscode.postMessage({ type: 'get-folder-tree-context' });

    function updateModelDropdown(defaultModel = null) {
        if (!models || models.length === 0) {
            modelSelect.innerHTML = '<option>No models found</option>';
            return;
        }
        modelSelect.innerHTML = models.map(m =>
            `<option value="${m.name}" ${m.name === defaultModel ? 'selected' : ''}>${m.name}${m.agentCapable ? ' ⚡' : ''}</option>`
        ).join('');
    }

    // Model switch handler.
    if (modelSelect) {
        modelSelect.onchange = () => {
            addSystemMessage(`Model selected: ${escapeHtml(modelSelect.value)}`);
        };
    }

    // ========== MENTION LOGIC ==========
    chatInput.oninput = (e) => {
        const val = chatInput.value;
        const pos = chatInput.selectionStart;
        const lastAt = val.lastIndexOf('@', pos - 1);
        
        if (lastAt !== -1 && !val.substring(lastAt, pos).includes(' ')) {
            mentionState.active = true;
            mentionState.startPos = lastAt;
            mentionState.query = val.substring(lastAt + 1, pos).toLowerCase();
            showMentions();
        } else {
            closeMentions();
        }
        chatInput.style.height = 'auto';
        chatInput.style.height = (chatInput.scrollHeight) + 'px';
    };

    function showMentions() {
        const filtered = files.filter(f => f.toLowerCase().includes(mentionState.query)).slice(0, 10);
        mentionState.items = filtered;
        
        if (filtered.length > 0) {
            mentionList.innerHTML = filtered.map((f, i) => 
                `<div class="mention-item ${i === mentionState.selectedIdx ? 'selected' : ''}" data-idx="${i}">${f}</div>`
            ).join('');
            mentionPopup.classList.remove('hidden');
            const rect = chatInput.getBoundingClientRect();
            mentionPopup.style.bottom = (window.innerHeight - rect.top + 10) + 'px';
        } else {
            closeMentions();
        }
    }

    function closeMentions() {
        mentionState.active = false;
        mentionPopup.classList.add('hidden');
        mentionState.selectedIdx = 0;
    }

    // ========== CHAT FLOW ==========
    function _dispatchPrompt({ prompt, modeValue, modelValue, contextValue }, { showUser = true } = {}) {
        if (!prompt || isProcessing) return;
        if (showUser) addUserMessage(prompt);
        const msgId = Date.now().toString();
        currentMsgId = msgId;
        addThinkingMessage(msgId);

        isProcessing = true;
        sendBtn.classList.add('hidden');
        stopBtn.classList.remove('hidden');

        requestRegistry.set(msgId, {
            prompt,
            mode: modeValue,
            model: modelValue,
            context: contextValue || ''
        });
        vscode.postMessage({ type: 'ask-ai', prompt, mode: modeValue, model: modelValue, id: msgId, context: contextValue || '' });
    }

    function sendMessage() {
        const text = chatInput.value.trim();
        if (!text || isProcessing) return;

        const contextValue = attachedContext || '';
        _dispatchPrompt(
            { prompt: text, modeValue: mode, modelValue: modelSelect.value, contextValue },
            { showUser: true }
        );
        // Clear one-shot attachments after sending (Cursor-like behavior)
        attachedContext = '';
        attachedContextLabel = '';
        updateAttachStatus();
        chatInput.value = '';
        chatInput.style.height = 'auto';
    }
    sendBtn.onclick = sendMessage;

    // STOP GENERATION LOGIC
    function stopGeneration() {
        if (!isProcessing || !currentMsgId) return;
        vscode.postMessage({ type: 'stop-ai', id: currentMsgId });
        addSystemMessage("⏹️ Generation stopped by user.");
        finishProcessing();
    }
    stopBtn.onclick = stopGeneration;

    function finishProcessing() {
        isProcessing = false;
        currentMsgId = null;
        sendBtn.classList.remove('hidden');
        stopBtn.classList.add('hidden');
    }

    chatInput.onkeydown = (e) => {
        if (mentionState.active) {
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                mentionState.selectedIdx = (mentionState.selectedIdx + 1) % mentionState.items.length;
                showMentions();
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                mentionState.selectedIdx = (mentionState.selectedIdx - 1 + mentionState.items.length) % mentionState.items.length;
                showMentions();
            } else if (e.key === 'Enter' || e.key === 'Tab') {
                e.preventDefault();
                insertMention(mentionState.items[mentionState.selectedIdx]);
            } else if (e.key === 'Escape') {
                closeMentions();
            }
            return;
        }
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            sendMessage();
        }
    };

    function insertMention(item) {
        const val = chatInput.value;
        const before = val.substring(0, mentionState.startPos);
        const after = val.substring(chatInput.selectionStart);
        chatInput.value = before + '@' + item + ' ' + after;
        chatInput.focus();
        closeMentions();
    }

    // ========== RENDERING HELPERS ==========
    function addUserMessage(text) {
        const el = document.createElement('div');
        el.className = 'message user-msg';
        el.innerHTML = `<div class="msg-icon">You</div><div class="msg-body">${escapeHtml(text)}</div>`;
        chatArea.appendChild(el);
        scrollToBottom();
    }

    function addThinkingMessage(id) {
        const el = document.createElement('div');
        el.className = 'message ai-msg thinking';
        el.id = `msg-${id}`;
        el.innerHTML = `<div class="msg-icon">AI</div><div class="msg-body"><div class="thinking-spinner">Searching & Planning...</div></div>`;
        chatArea.appendChild(el);
        scrollToBottom();
    }

    function appendAIChunk(chunk, id) {
        const el = document.getElementById(`msg-${id}`);
        if (!el) return;
        const body = el.querySelector('.msg-body');
        const thinking = body.querySelector('.thinking-spinner');
        if (thinking) thinking.remove();

        // If this is the initial heartbeat, just show it
        if (chunk.includes("📡 Connection established")) {
            body.innerHTML = `<div class="system-status">${chunk}</div>`;
            return;
        }

        const span = document.createElement('span');
        span.textContent = chunk;
        body.appendChild(span);
        scrollToBottom();
    }

    // Event Delegation: Use document for all dynamic buttons (including modals)
    document.addEventListener('click', (e) => {
        const btn = e.target.closest('button');
        if (!btn) return;

        console.log(`[UI] Button clicked: ${btn.className}`, btn.dataset);

        if (btn.classList.contains('copy-btn')) {
            const id = btn.getAttribute('data-id');
            const text = codeRegistry.get(id);
            if (text) {
                navigator.clipboard.writeText(text).then(() => {
                    const oldText = btn.textContent;
                    btn.textContent = 'Copied!';
                    setTimeout(() => btn.textContent = oldText, 2000);
                });
            }
        } else if (btn.classList.contains('accept-patch-btn')) {
            const id = btn.getAttribute('data-id');
            const code = codeRegistry.get(id);
            console.log(`[UI] Accept Patch clicked on ID: ${id}. Code found: ${!!code}`);
            if (code) vscode.postMessage({ type: 'apply-edit', code: code });
        } else if (btn.classList.contains('create-file-btn')) {
            const id = btn.getAttribute('data-id');
            const path = btn.getAttribute('data-path');
            const code = codeRegistry.get(id);
            console.log(`[UI] Accept Create clicked on ID: ${id} for Path: ${path}. Code found: ${!!code}`);
            if (code) vscode.postMessage({ type: 'create-file', path: path, code: code });
        } else if (btn.classList.contains('undo-edit-btn')) {
            const editId = btn.getAttribute('data-edit-id');
            if (editId) vscode.postMessage({ type: 'undo-edit', editId });
        } else if (btn.classList.contains('ops-apply-all')) {
            const msgId = btn.getAttribute('data-msg-id');
            applyOpsForMessage(msgId);
        } else if (btn.classList.contains('ops-apply-one')) {
            const msgId = btn.getAttribute('data-msg-id');
            const opId = btn.getAttribute('data-op-id');
            applyOpsForMessage(msgId, opId ? [opId] : null);
        } else if (btn.classList.contains('ops-undo-one')) {
            const opId = btn.getAttribute('data-op-id');
            if (opId) vscode.postMessage({ type: 'undo-op', opId });
        } else if (btn.classList.contains('ops-reject-one')) {
            const msgId = btn.getAttribute('data-msg-id');
            const opId = btn.getAttribute('data-op-id');
            rejectOpForMessage(msgId, opId);
        } else if (btn.classList.contains('ops-undo-all')) {
            const msgId = btn.getAttribute('data-msg-id');
            undoAllForMessage(msgId);
        } else if (btn.classList.contains('ops-open-review')) {
            const msgId = btn.getAttribute('data-msg-id');
            openReviewModal(msgId);
        } else if (btn.classList.contains('ops-review-close')) {
            closeReviewModal();
        } else if (btn.classList.contains('ops-review-diff')) {
            const msgId = btn.getAttribute('data-msg-id');
            const opId = btn.getAttribute('data-op-id');
            openDiffForOp(msgId, opId);
        } else if (btn.classList.contains('retry-btn')) {
            const failedMsgId = btn.getAttribute('data-msg-id');
            retryFailedRequest(failedMsgId);
        } else if (btn.classList.contains('reject')) {
            console.log(`[UI] Reject clicked.`);
            const container = btn.closest('.inline-review-bar, .create-file-bar');
            const codeBlock = container?.nextElementSibling;
            if (container) container.remove();
            if (codeBlock && codeBlock.classList.contains('proposed-code')) codeBlock.remove();
            saveState(); // Update persistence
        }
    });

    function saveState() {
        const registryObj = {};
        codeRegistry.forEach((v, k) => registryObj[k] = v);
        vscode.setState({
            codeRegistry: registryObj
            // chatHtml: chatArea.innerHTML // REFRESH FIX: Do not persist chat HTML across reload
        });
    }

    function renderAIResponse(text, id) {
        const body = document.querySelector(`#msg-${id} .msg-body`);
        if (!body) return;

        let formatted = text;

        // 0. Parse multi-file ops protocol first (and remove from rendered text)
        const parsed = parseOpsFromText(formatted);
        if (parsed.ops.length > 0) {
            opsRegistry.set(id, { ops: parsed.ops, previews: null, applied: new Set(), rejected: new Set(), dismissed: false });
            formatted = parsed.remainingText;
        }

        // 1. Process SURGICAL PATCHES (SEARCH/REPLACE)
        // Hardened: Flexible markers (3+), optional colons, and trailing text in closing tags
        const patchRegex = /[<]{3,}\s*SEARCH:?\n([\s\S]*?)\n(?:[=]{3,}|[>]{3,}\s*REPLACE.*)\n?([\s\S]*?)\n?[>]{3,}\s*REPLACE.*/gi;
        formatted = formatted.replace(patchRegex, (match, search, replace) => {
            const blockId = `patch-${Math.random().toString(36).substr(2, 9)}`;
            const actualContent = replace ? match : search;
            codeRegistry.set(blockId, actualContent);
            return `<div class="inline-review-bar">
                <span class="review-status">🛠️ PROPOSED EDIT</span>
                <div class="review-actions">
                    <button class="review-btn accept accept-patch-btn" data-id="${blockId}">Accept</button>
                    <button class="review-btn reject" data-id="${blockId}">Reject</button>
                </div>
            </div>
            <pre class="code-content proposed-code"><code>${escapeHtml(match)}</code></pre>`;
        });

        // 2. Process CREATE FILES (Legacy inline format)
        // Hardened: Flexible markers (3+), optional colons, catch both CREATE and CREATE_FILE
        const createRegex = /[<]{3,}\s*(?:CREATE_FILE|CREATE):?\s*([^\n]+)\n([\s\S]*?)\n[>]{3,}\s*(?:CREATE_FILE|CREATE).*/gi;
        formatted = formatted.replace(createRegex, (match, path, content) => {
            const blockId = `create-${Math.random().toString(36).substr(2, 9)}`;
            const cleanPath = path.trim().replace(/^:/, ''); // Cleanup path if colon was captured
            codeRegistry.set(blockId, content);
            return `<div class="create-file-bar">
                <span class="create-file-info">📄 NEW FILE: ${cleanPath}</span>
                <div class="review-actions">
                    <button class="create-file-btn accept" data-id="${blockId}" data-path="${cleanPath}">Accept & Create</button>
                    <button class="review-btn reject">Reject</button>
                </div>
            </div>
            <pre class="code-content proposed-code"><code>${escapeHtml(content)}</code></pre>`;
        });

        // 3. Process STANDARD CODE BLOCKS
        const codeRegex = /```(\w+)?\n([\s\S]*?)```/g;
        formatted = formatted.replace(codeRegex, (match, lang, code) => {
            const blockId = `code-${Math.random().toString(36).substr(2, 9)}`;
            codeRegistry.set(blockId, code);
            return `<div class="code-block">
                <div class="code-header">
                    <span>${lang || 'code'}</span>
                    <button class="copy-btn" data-id="${blockId}">Copy</button>
                </div>
                <pre class="code-content"><code>${escapeHtml(code)}</code></pre>
            </div>`;
        });

        // Fallback: Catch obvious code that isn't wrapped in backticks (for "Copy" availability)
        const rawCodeDetect = /(^|\n)(import |def |class |let |const |var |function |# |if |for |while )[\s\S]+?(\n\n|$)/g;
        // Only if it's not already inside a special block
        if (!formatted.includes('class="code-block"') && !formatted.includes('class="proposed-code"')) {
            formatted = formatted.replace(rawCodeDetect, (match) => {
                const blockId = `code-raw-${Math.random().toString(36).substr(2, 9)}`;
                const code = match.trim();
                codeRegistry.set(blockId, code);
                return `\n<div class="code-block raw">
                    <div class="code-header"><span>Auto-detect</span><button class="copy-btn" data-id="${blockId}">Copy</button></div>
                    <pre class="code-content"><code>${escapeHtml(code)}</code></pre>
                </div>\n`;
            });
        }

        // 4. Handle remaining newlines
        formatted = formatted.replace(/\n/g, '<br>');

        // If we parsed ops, prepend a Proposed Changes panel placeholder
        if (opsRegistry.has(id)) {
            body.innerHTML = `<div class="ops-panel" id="ops-panel-${id}">${renderOpsPanelSkeleton(id)}</div><div class="ops-response">${formatted}</div>`;
            requestOpsPreview(id);
        } else {
            body.innerHTML = formatted;
        }
        saveState(); // Persist final response
    }

    function updateReasoningStep(step, id) {
        const el = document.getElementById(`msg-${id}`);
        if (el) {
            const body = el.querySelector('.msg-body');
            body.insertAdjacentHTML('afterbegin', `<div class="reasoning-step">🔹 ${step}</div>`);
        }
    }

    function renderAIError(err, id) {
        const body = document.querySelector(`#msg-${id} .msg-body`);
        if (!body) return;
        body.innerHTML = `<div class="ai-error">❌ ${escapeHtml(err)}</div>
            <div style="margin-top:8px;">
                <button class="review-btn retry-btn" data-msg-id="${id}">Resend</button>
            </div>`;
    }

    function retryFailedRequest(failedMsgId) {
        const req = requestRegistry.get(failedMsgId);
        if (!req) {
            addSystemMessage('Unable to resend: original request not found.');
            return;
        }
        _dispatchPrompt(
            {
                prompt: req.prompt,
                modeValue: req.mode || mode,
                modelValue: req.model || modelSelect.value,
                contextValue: req.context || ''
            },
            { showUser: true }
        );
    }

    function addSystemMessage(text) {
        const el = document.createElement('div');
        el.className = 'message system-msg';
        el.innerHTML = `<div class="msg-icon">ℹ️</div><div class="msg-body">${text}</div>`;
        chatArea.appendChild(el);
        scrollToBottom();
    }

    function updateAttachStatus() {
        if (!attachStatus) return;
        if (attachedContext && attachedContextLabel) {
            attachStatus.textContent = `Context: ${attachedContextLabel}`;
            attachStatus.classList.remove('hidden');
        } else {
            attachStatus.textContent = '';
            attachStatus.classList.add('hidden');
        }
    }

    // Context shortcuts (like Cursor)
    // Use keyboard modifiers sparingly; keep UX simple.
    document.addEventListener('keydown', (e) => {
        // Ctrl+Alt+O: attach open files
        if (e.ctrlKey && e.altKey && e.key.toLowerCase() === 'o') {
            vscode.postMessage({ type: 'get-open-files-context' });
        }
        // Ctrl+Alt+T: attach folder tree
        if (e.ctrlKey && e.altKey && e.key.toLowerCase() === 't') {
            vscode.postMessage({ type: 'get-folder-tree-context' });
        }
    });

    function addAppliedMessage(path, editId) {
        const el = document.createElement('div');
        el.className = 'message system-msg';
        const safePath = escapeHtml(path || 'active file');
        const undoBtn = editId
            ? `<button class="review-btn undo-edit-btn" data-edit-id="${editId}">Undo</button>`
            : '';
        el.innerHTML = `<div class="msg-icon">✅</div>
            <div class="msg-body">
                Applied: <b>${safePath}</b>
                <span style="margin-left:8px;">${undoBtn}</span>
            </div>`;
        chatArea.appendChild(el);
        scrollToBottom();
        saveState();
    }

    function renderOpsPanelSkeleton(msgId) {
        return `<div class="inline-review-bar">
            <span class="review-status">Proposed changes</span>
            <div class="review-actions">
                <button class="review-btn accept ops-apply-all" data-msg-id="${msgId}">Keep all</button>
                <button class="review-btn reject ops-undo-all" data-msg-id="${msgId}">Undo all</button>
                <button class="review-btn ops-open-review" data-msg-id="${msgId}">Review</button>
            </div>
        </div>
        <div class="ops-list">Preparing previews...</div>`;
    }

    function requestOpsPreview(msgId) {
        const entry = opsRegistry.get(msgId);
        if (!entry) return;
        const requestId = `prev-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
        previewRequestMap.set(requestId, msgId);
        vscode.postMessage({ type: 'preview-ops', requestId, ops: entry.ops });
    }

    function handleOpsPreview(msg) {
        const msgId = previewRequestMap.get(msg.requestId);
        if (!msgId) return;
        previewRequestMap.delete(msg.requestId);

        const entry = opsRegistry.get(msgId);
        if (!entry) return;
        entry.previews = Array.isArray(msg.previews) ? msg.previews : [];
        opsRegistry.set(msgId, entry);

        const panel = document.getElementById(`ops-panel-${msgId}`);
        if (!panel) return;
        panel.innerHTML = renderOpsPanel(msgId, entry);
        saveState();

        // Cursor-like auto-apply: if enabled and we're in agent mode, apply all ops immediately.
        if (autoApply && mode === 'agent' && entry.ops && entry.ops.length > 0) {
            applyOpsForMessage(msgId);
        }
    }

    function handleOpsApplied(msg) {
        const msgId = msg.requestId ? previewRequestMap.get(msg.requestId) : null;
        if (msg.requestId) previewRequestMap.delete(msg.requestId);

        if (msg && msg.result && msg.result.success) {
            addSystemMessage(`✅ Applied ${msg.result.results?.length || 0} operation(s).`);
            if (msgId && opsRegistry.has(msgId)) {
                const entry = opsRegistry.get(msgId);
                (msg.result.results || []).forEach(r => { if (r && r.ok) entry.applied.add(r.opId); });
                opsRegistry.set(msgId, entry);
                const panel = document.getElementById(`ops-panel-${msgId}`);
                if (panel) panel.innerHTML = renderOpsPanel(msgId, entry);
            }
        } else if (msg && msg.result && msg.result.error) {
            addSystemMessage(`❌ Apply failed: ${escapeHtml(msg.result.error)}`);
        }
    }

    function handleOpUndone(msg) {
        if (msg.error) {
            addSystemMessage(`❌ Undo failed: ${escapeHtml(msg.error)}`);
        } else {
            addSystemMessage(`↩️ Undone operation: ${escapeHtml(msg.opId)}`);
            // Remove applied marker across all messages
            for (const [msgId, entry] of opsRegistry.entries()) {
                if (entry.applied && entry.applied.has(msg.opId)) {
                    entry.applied.delete(msg.opId);
                    opsRegistry.set(msgId, entry);
                    const panel = document.getElementById(`ops-panel-${msgId}`);
                    if (panel) panel.innerHTML = renderOpsPanel(msgId, entry);
                    break;
                }
            }
        }
    }

    function handleOpsUndone(msg) {
        if (msg && msg.error) {
            addSystemMessage(`❌ Undo all failed: ${escapeHtml(msg.error)}`);
        } else {
            addSystemMessage(`↩️ Undone ${msg.opIds?.length || 0} operation(s).`);
        }
    }

    function applyOpsForMessage(msgId, onlyOpIds = null) {
        const entry = opsRegistry.get(msgId);
        if (!entry) return;

        // UI OPTIMIZATION: If applying all, dismiss the master bar for a cleaner history
        if (!onlyOpIds) {
            entry.dismissed = true;
            const panel = document.getElementById(`ops-panel-${msgId}`);
            if (panel) panel.innerHTML = renderOpsPanel(msgId, entry);
        }

        const ops = onlyOpIds
            ? entry.ops.filter(o => onlyOpIds.includes(o.opId))
            : entry.ops;

        const requestId = `apply-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
        // Associate requestId -> msgId so apply results can update UI state
        previewRequestMap.set(requestId, msgId);
        vscode.postMessage({ type: 'apply-ops', requestId, ops });
    }

    function rejectOpForMessage(msgId, opId) {
        if (!msgId || !opId) return;
        const entry = opsRegistry.get(msgId);
        if (!entry) return;
        entry.rejected.add(opId);
        // Filter out rejected ops from display + future apply-all
        entry.ops = entry.ops.filter(o => o.opId !== opId);
        if (Array.isArray(entry.previews)) entry.previews = entry.previews.filter(p => p.opId !== opId);
        opsRegistry.set(msgId, entry);
        const panel = document.getElementById(`ops-panel-${msgId}`);
        if (panel) panel.innerHTML = renderOpsPanel(msgId, entry);
        saveState();
    }

    function renderOpsPanel(msgId, entry) {
        const previews = entry.previews || [];
        const applied = entry.applied || new Set();
        const opsById = new Map(entry.ops.map(o => [o.opId, o]));

        const itemsHtml = previews.map(p => {
            const op = opsById.get(p.opId) || {};
            const title = p.type === 'rename_path'
                ? `${escapeHtml(p.from || op.from || '')} → ${escapeHtml(p.to || op.to || '')}`
                : escapeHtml(p.path || op.path || '');

            const ok = !!p.ok;
            const statusText = ok ? 'Ready' : 'Needs attention';
            const statusClass = ok ? 'success' : 'rejected';

            const isApplied = applied.has(p.opId);
            const actionBtns = isApplied
                ? `<button class="review-btn ops-undo-one" data-op-id="${p.opId}">Undo</button>`
                : `<button class="review-btn accept ops-apply-one" data-msg-id="${msgId}" data-op-id="${p.opId}">Apply</button>
                   <button class="review-btn reject ops-reject-one" data-msg-id="${msgId}" data-op-id="${p.opId}">Reject</button>`;

            const diffHtml = renderDiffForPreview(p);

            return `<div class="ops-item">
                <div class="ops-item-header">
                    <div class="ops-item-title"><b>${escapeHtml(p.type || op.type || 'op')}</b> ${title}</div>
                    <div class="ops-item-actions">
                        <span class="review-status ${statusClass}">${statusText}</span>
                        ${actionBtns}
                    </div>
                </div>
                <div class="ops-item-body">${diffHtml}</div>
            </div>`;
        }).join('');

        // UI OPTIMIZATION: Hide the bar if already clicked (entry.dismissed is true)
        const reviewBar = entry.dismissed ? '' : `<div class="inline-review-bar">
            <span class="review-status">Proposed changes</span>
            <div class="review-actions">
                <button class="review-btn accept ops-apply-all" data-msg-id="${msgId}">Keep all</button>
                <button class="review-btn reject ops-undo-all" data-msg-id="${msgId}">Undo all</button>
                <button class="review-btn ops-open-review" data-msg-id="${msgId}">Review</button>
            </div>
        </div>`;

        return `${reviewBar}<div class="ops-list">${itemsHtml || 'No operations found.'}</div>`;
    }

    function undoAllForMessage(msgId) {
        const entry = opsRegistry.get(msgId);
        if (!entry) return;
        const appliedIds = Array.from(entry.applied || []);
        if (appliedIds.length === 0) {
            addSystemMessage('Nothing to undo.');
            return;
        }

        // UI OPTIMIZATION: Dismiss the master bar
        entry.dismissed = true;

        const requestId = `undo-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
        previewRequestMap.set(requestId, msgId);
        vscode.postMessage({ type: 'undo-ops', requestId, opIds: appliedIds });
        // Optimistically clear applied markers
        entry.applied = new Set();
        opsRegistry.set(msgId, entry);
        const panel = document.getElementById(`ops-panel-${msgId}`);
        if (panel) panel.innerHTML = renderOpsPanel(msgId, entry);
    }

    function openDiffForOp(msgId, opId) {
        const entry = opsRegistry.get(msgId);
        if (!entry || !Array.isArray(entry.previews)) return;
        const p = entry.previews.find(x => x.opId === opId);
        if (!p) return;
        const title = p.type === 'rename_path'
            ? `Review rename`
            : `Review ${p.type}: ${p.path || ''}`;
        vscode.postMessage({
            type: 'open-diff',
            title,
            beforeText: (p.before || '').toString(),
            afterText: (p.after || '').toString()
        });
    }

    function openReviewModal(msgId) {
        const entry = opsRegistry.get(msgId);
        if (!entry || !Array.isArray(entry.previews)) return;
        closeReviewModal();

        const modal = document.createElement('div');
        modal.className = 'ops-review-modal';
        modal.id = 'ops-review-modal';

        const rows = entry.previews.map(p => {
            const isApplied = entry.applied && entry.applied.has(p.opId);
            const keepUndoBtn = isApplied
                ? `<button class="review-btn ops-undo-one" data-op-id="${p.opId}">Undo</button>`
                : `<button class="review-btn accept ops-apply-one" data-msg-id="${msgId}" data-op-id="${p.opId}">Keep</button>`;
            const diffBtn = `<button class="review-btn ops-review-diff" data-msg-id="${msgId}" data-op-id="${p.opId}">View</button>`;
            const pathLabel = p.type === 'rename_path'
                ? `${escapeHtml(p.from || '')} → ${escapeHtml(p.to || '')}`
                : escapeHtml(p.path || '');
            return `<div class="ops-review-row">
                <div class="ops-review-path"><b>${escapeHtml(p.type)}</b> ${pathLabel}</div>
                <div class="ops-review-actions">${diffBtn}${keepUndoBtn}</div>
            </div>`;
        }).join('');

        modal.innerHTML = `<div class="ops-review-card">
            <div class="ops-review-header">
                <div class="ops-review-title">Review changes</div>
                <button class="review-btn ops-review-close">Close</button>
            </div>
            <div class="ops-review-body">
                <div class="ops-review-bulk">
                    <button class="review-btn accept ops-apply-all" data-msg-id="${msgId}">Keep all</button>
                    <button class="review-btn reject ops-undo-all" data-msg-id="${msgId}">Undo all</button>
                </div>
                <div class="ops-review-list">${rows || 'No changes.'}</div>
            </div>
        </div>`;

        document.body.appendChild(modal);
    }

    function closeReviewModal() {
        const existing = document.getElementById('ops-review-modal');
        if (existing) existing.remove();
    }

    function renderDiffForPreview(p) {
        if (p.type === 'mkdir') {
            return `<div class="ops-note">Directory will be created.</div>`;
        }
        if (p.type === 'rename_path') {
            return `<div class="ops-note">Rename path.</div>`;
        }
        if (typeof p.before !== 'string' && typeof p.after !== 'string') return '';
        const before = p.before || '';
        const after = p.after || '';
        if (before === '' && after !== '' && (p.type === 'create_file')) {
            return `<pre class="code-content proposed-code"><code>${escapeHtml(after)}</code></pre>`;
        }
        const diff = makeUnifiedDiff(before, after, 3);
        return `<pre class="code-content proposed-code"><code>${escapeHtml(diff)}</code></pre>`;
    }

    function makeUnifiedDiff(beforeText, afterText, contextLines = 3) {
        // Simple line-based diff: finds common prefix/suffix and marks middle as removed/added.
        const a = (beforeText || '').split('\n');
        const b = (afterText || '').split('\n');

        let start = 0;
        while (start < a.length && start < b.length && a[start] === b[start]) start++;

        let endA = a.length - 1;
        let endB = b.length - 1;
        while (endA >= start && endB >= start && a[endA] === b[endB]) { endA--; endB--; }

        const preStart = Math.max(0, start - contextLines);
        const pre = a.slice(preStart, start);

        const removed = a.slice(start, endA + 1);
        const added = b.slice(start, endB + 1);

        const postEndA = Math.min(a.length, endA + 1 + contextLines);
        const post = a.slice(endA + 1, postEndA);

        const lines = [];
        lines.push('--- before');
        lines.push('+++ after');
        for (const l of pre) lines.push(` ${l}`);
        for (const l of removed) lines.push(`-${l}`);
        for (const l of added) lines.push(`+${l}`);
        for (const l of post) lines.push(` ${l}`);
        return lines.join('\n');
    }

    function parseOpsFromText(text) {
        let remaining = text || '';
        const ops = [];

        function genOpId() {
            return `op-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
        }

        // EDIT_FILE blocks (or EDIT legacy)
        // Hardened: Allow optional Markdown characters surrounding the tags
        const editFileRegex = /[\s\S]*?[<]{3,}\s*(?:EDIT_FILE|EDIT):?\s*([^\n]+)\n([\s\S]*?)\n[>]{3,}\s*(?:EDIT_FILE|EDIT).*/gi;
        remaining = remaining.replace(editFileRegex, (match, filePath, body) => {
            const opId = genOpId();
            ops.push({ opId, type: 'edit_file', path: filePath.trim().replace(/^:/, ''), patch: body.trim() });
            return '';
        });

        // CREATE_FILE blocks (or CREATE legacy)
        const createFileRegex = /[\s\S]*?[<]{3,}\s*(?:CREATE_FILE|CREATE):?\s*([^\n]+)\n([\s\S]*?)\n[>]{3,}\s*(?:CREATE_FILE|CREATE).*/gi;
        remaining = remaining.replace(createFileRegex, (match, filePath, content) => {
            const opId = genOpId();
            ops.push({ opId, type: 'create_file', path: filePath.trim().replace(/^:/, ''), content: content.replace(/\s+$/, '') });
            return '';
        });

        // DELETE_FILE blocks (or DELETE legacy)
        const deleteFileRegex = /[\s\S]*?[<]{3,}\s*(?:DELETE_FILE|DELETE):?\s*([^\n]+)\n[>]{3,}\s*(?:DELETE_FILE|DELETE).*/gi;
        remaining = remaining.replace(deleteFileRegex, (match, filePath) => {
            const opId = genOpId();
            ops.push({ opId, type: 'delete_file', path: filePath.trim().replace(/^:/, '') });
            return '';
        });

        // MKDIR blocks
        const mkdirRegex = /[\s\S]*?[<]{3,}\s*MKDIR:?\s*([^\n]+)\n[>]{3,}\s*MKDIR.*/gi;
        remaining = remaining.replace(mkdirRegex, (match, dirPath) => {
            const opId = genOpId();
            ops.push({ opId, type: 'mkdir', path: dirPath.trim().replace(/^:/, '') });
            return '';
        });

        // RENAME_PATH blocks
        const renameRegex = /[\s\S]*?[<]{3,}\s*RENAME_PATH:?\s*([^\n]+?)\s*->\s*([^\n]+)\n[>]{3,}\s*RENAME_PATH.*/gi;
        remaining = remaining.replace(renameRegex, (match, fromPath, toPath) => {
            const opId = genOpId();
            ops.push({ opId, type: 'rename_path', from: fromPath.trim().replace(/^:/, ''), to: toPath.trim() });
            return '';
        });

        return { ops, remainingText: remaining.trim() };
    }

    function scrollToBottom() { 
        setTimeout(() => {
            chatArea.scrollTop = chatArea.scrollHeight; 
        }, 10);
    }
    function escapeHtml(t) { return t.replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m])); }
})();
