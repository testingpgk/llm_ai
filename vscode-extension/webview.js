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
                addSystemMessage(`✅ Applied: ${msg.path}`);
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
    }
    modeAskBtn.onclick = () => setMode('ask');
    modeAgentBtn.onclick = () => setMode('agent');

    function updateModelDropdown(defaultModel = null) {
        if (!models || models.length === 0) {
            modelSelect.innerHTML = '<option>No models found</option>';
            return;
        }
        modelSelect.innerHTML = models.map(m =>
            `<option value="${m.name}" ${m.name === defaultModel ? 'selected' : ''}>${m.name}${m.agentCapable ? ' ⚡' : ''}</option>`
        ).join('');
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
    function sendMessage() {
        const text = chatInput.value.trim();
        if (!text || isProcessing) return;

        addUserMessage(text);
        chatInput.value = '';
        chatInput.style.height = 'auto';

        const msgId = Date.now().toString();
        currentMsgId = msgId;
        addThinkingMessage(msgId);

        isProcessing = true;
        sendBtn.classList.add('hidden');
        stopBtn.classList.remove('hidden');

        vscode.postMessage({ type: 'ask-ai', prompt: text, mode, model: modelSelect.value, id: msgId });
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

    // Event Delegation: Use one listener for all dynamic buttons
    chatArea.addEventListener('click', (e) => {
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

        // 1. Process SURGICAL PATCHES (SEARCH/REPLACE)
        // Hardened: Allow optional colons and handle missing ======= gracefully
        const patchRegex = /<<<<<<< SEARCH:?\n([\s\S]*?)\n(?:=======|>>>>>>> REPLACE)\n?([\s\S]*?)\n?>>>>>>> REPLACE/g;
        formatted = formatted.replace(patchRegex, (match, search, replace) => {
            const blockId = `patch-${Math.random().toString(36).substr(2, 9)}`;
            // If SEARCH block contains both search and replace (because separator was missed), use full match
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

        // 2. Process CREATE FILES
        // Hardened: Allow optional colons
        const createRegex = /<<<<<<< CREATE:? ([^\n]+)\n([\s\S]*?)\n>>>>>>> CREATE/g;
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

        body.innerHTML = formatted;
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
        if (body) body.innerHTML = `<div class="ai-error">❌ ${err}</div>`;
    }

    function addSystemMessage(text) {
        const el = document.createElement('div');
        el.className = 'message system-msg';
        el.innerHTML = `<div class="msg-icon">ℹ️</div><div class="msg-body">${text}</div>`;
        chatArea.appendChild(el);
        scrollToBottom();
    }

    function scrollToBottom() { 
        setTimeout(() => {
            chatArea.scrollTop = chatArea.scrollHeight; 
        }, 10);
    }
    function escapeHtml(t) { return t.replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m])); }
})();
