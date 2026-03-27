(function () {
    const vscode = acquireVsCodeApi();

    // State
    let mode = 'ask'; // ask | agent
    let models = [];
    let files = [];
    let dirs = [];
    let mentionState = { active: false, query: '', startPos: 0, selectedIdx: 0 };
    let lastRequest = null; // { prompt, mode, model, context, msgId }

    // Elements
    const chatArea = document.getElementById('chat-area');
    const chatInput = document.getElementById('chat-input');
    const sendBtn = document.getElementById('send-btn');
    const modelSelect = document.getElementById('model-select');
    const modeAskBtn = document.getElementById('mode-ask');
    const modeAgentBtn = document.getElementById('mode-agent');
    const modeIndicator = document.getElementById('mode-indicator');
    const mentionPopup = document.getElementById('mention-popup');
    const mentionList = document.getElementById('mention-list');

    // ========== INIT ==========
    vscode.postMessage({ type: 'init' });
    vscode.postMessage({ type: 'get-models' });
    vscode.postMessage({ type: 'list-files' });
    vscode.postMessage({ type: 'list-dirs' });

    // ========== MESSAGE HANDLER ==========
    window.addEventListener('message', event => {
        const msg = event.data;
        switch (msg.type) {
            case 'init-data':
                break;

            case 'models-loaded':
                models = msg.data;
                updateModelDropdown();
                break;

            case 'files-listed':
                files = msg.data;
                break;

            case 'dirs-listed':
                dirs = msg.data;
                break;

            case 'context-data':
                handleContextData(msg.data);
                break;

            case 'file-content':
                handleFileContent(msg.data, msg.path);
                break;

            case 'ai-response':
                renderAIResponse(msg.data, msg.id);
                break;

            case 'ai-error':
                renderAIError(msg.message, msg.id);
                break;

            case 'ai-response-applied':
                markResponseAsApplied(msg.id, msg.filePath);
                break;

            case 'set-mode':
                setMode(msg.mode);
                break;

            case 'change-applied': {
                addSystemMessage(`✅ Changes applied to ${msg.path}`);
                const btn = document.querySelector(`.apply-btn[data-path="${msg.path}"]`) || 
                            document.querySelector(`.delete-btn[data-path="${msg.path}"]`);
                if (btn) {
                    btn.innerText = msg.action === 'deleted' ? 'Deleted' : 'Applied';
                    btn.classList.add('applied');
                    btn.disabled = true;
                }
                break;
            }

            case 'change-rejected': {
                addSystemMessage(`❌ Changes rejected for ${msg.path}`);
                const btn = document.querySelector(`.apply-btn[data-path="${msg.path}"]`) || 
                            document.querySelector(`.delete-btn[data-path="${msg.path}"]`);
                if (btn) {
                    btn.innerText = 'Rejected';
                    btn.classList.add('rejected');
                    btn.disabled = true;
                }
                break;
            }

            case 'error':
                addSystemMessage(`⚠️ Error: ${msg.message}`);
                break;
        }
    });

    // ========== MODE TOGGLE ==========
    function setMode(m) {
        mode = m;
        modeAskBtn.classList.toggle('active', m === 'ask');
        modeAgentBtn.classList.toggle('active', m === 'agent');
        
        const ind = document.getElementById('mode-indicator');
        if (ind) {
            ind.textContent = m.toUpperCase();
            ind.className = `mode-indicator ${m}`;
        }
        updateModelDropdown();
    }

    modeAskBtn.onclick = () => setMode('ask');
    modeAgentBtn.onclick = () => setMode('agent');

    function updateModelDropdown() {
        const filtered = mode === 'agent'
            ? models.filter(m => m.agentCapable)
            : models;

        modelSelect.innerHTML = filtered.map(m =>
            `<option value="${m.name}">${m.name}${m.agentCapable ? ' ⚡' : ''}</option>`
        ).join('');
    }

    // ========== CHAT ==========
    async function sendMessage() {
        const text = chatInput.value.trim();
        if (!text) return;

        // Hide "How can we build today?" natively on first interaction
        const welcomeHero = document.getElementById('ns-welcome');
        if (welcomeHero) welcomeHero.style.display = 'none';

        addUserMessage(text);
        chatInput.value = '';
        chatInput.style.height = 'auto';

        const msgId = Date.now().toString();
        addThinkingMessage(msgId);

        // Build context from @mentions and active editor
        let contextStr = '';
        const mentions = text.match(/@\S+/g);
        if (mentions) {
            for (const mention of mentions) {
                const filePath = mention.substring(1);
                if (files.includes(filePath)) {
                    vscode.postMessage({ type: 'read-file', path: filePath });
                    contextStr += `[Referenced file: ${filePath}]\n`;
                }
            }
        }

        const payload = {
            type: 'ask-ai',
            prompt: text,
            mode: mode,
            model: modelSelect.value,
            context: contextStr,
            id: msgId
        };
        lastRequest = payload;
        vscode.postMessage(payload);
    }

    sendBtn.onclick = sendMessage;
    chatInput.onkeydown = (e) => {
        if (mentionState.active) {
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                navigateMention(1);
                return;
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                navigateMention(-1);
                return;
            } else if (e.key === 'Enter' || e.key === 'Tab') {
                e.preventDefault();
                selectMention();
                return;
            } else if (e.key === 'Escape') {
                closeMention();
                return;
            }
        }

        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            sendMessage();
        }
    };

    // Auto-resize input
    chatInput.oninput = () => {
        chatInput.style.height = 'auto';
        chatInput.style.height = Math.min(chatInput.scrollHeight, 120) + 'px';
        checkForMention();
    };

    // ========== @-MENTION SYSTEM ==========
    function checkForMention() {
        const val = chatInput.value;
        const cursor = chatInput.selectionStart;

        // Find the last @ before cursor
        let atPos = -1;
        for (let i = cursor - 1; i >= 0; i--) {
            if (val[i] === '@') { atPos = i; break; }
            if (val[i] === ' ' || val[i] === '\n') break;
        }

        if (atPos >= 0) {
            const query = val.substring(atPos + 1, cursor).toLowerCase();
            mentionState = { active: true, query, startPos: atPos, selectedIdx: 0 };
            renderMentionPopup(query);
        } else {
            closeMention();
        }
    }

    function renderMentionPopup(query) {
        mentionList.innerHTML = '';
        let items = [];

        // Categories
        const categories = [
            {
                label: 'Files',
                icon: '📄',
                items: files.filter(f => f.toLowerCase().includes(query)).slice(0, 8).map(f => ({ label: f, value: f, type: 'file' }))
            },
            {
                label: 'Directories',
                icon: '📁',
                items: dirs.filter(d => d.toLowerCase().includes(query)).slice(0, 5).map(d => ({ label: d, value: d + '/', type: 'dir' }))
            },
            {
                label: 'Code Context',
                icon: '💻',
                items: [
                    { label: 'Current File', value: 'currentFile', type: 'context', desc: 'Active editor file' },
                    { label: 'Selection', value: 'selection', type: 'context', desc: 'Selected code' }
                ].filter(i => i.label.toLowerCase().includes(query) || query === '')
            }
        ];

        // If query is empty (just typed @), show all categories
        categories.forEach(cat => {
            if (cat.items.length === 0) return;

            const catEl = document.createElement('div');
            catEl.className = 'mention-category';
            catEl.textContent = `${cat.icon} ${cat.label}`;
            mentionList.appendChild(catEl);

            cat.items.forEach(item => {
                items.push(item);
                const el = document.createElement('div');
                el.className = 'mention-item';
                el.innerHTML = `
                    <span class="icon">${cat.icon}</span>
                    <span class="label">${item.label}</span>
                    ${item.desc ? `<span class="desc">${item.desc}</span>` : ''}
                `;
                el.onclick = () => {
                    mentionState.selectedIdx = items.length - 1;
                    selectMention();
                };
                mentionList.appendChild(el);
            });
        });

        if (items.length > 0) {
            mentionPopup.classList.remove('hidden');
            highlightMention(0);
        } else {
            closeMention();
        }

        // Store items for selection
        mentionState.items = items;
    }

    function navigateMention(dir) {
        if (!mentionState.items) return;
        mentionState.selectedIdx = Math.max(0, Math.min(mentionState.items.length - 1, mentionState.selectedIdx + dir));
        highlightMention(mentionState.selectedIdx);
    }

    function highlightMention(idx) {
        const items = mentionList.querySelectorAll('.mention-item');
        items.forEach((el, i) => el.classList.toggle('selected', i === idx));
    }

    function selectMention() {
        if (!mentionState.items || mentionState.items.length === 0) return;
        const item = mentionState.items[mentionState.selectedIdx];

        const val = chatInput.value;
        const before = val.substring(0, mentionState.startPos);
        const after = val.substring(chatInput.selectionStart);
        chatInput.value = before + '@' + item.value + ' ' + after;
        chatInput.selectionStart = chatInput.selectionEnd = before.length + item.value.length + 2;

        // If context item, request it
        if (item.type === 'context') {
            vscode.postMessage({ type: 'get-context' });
        }

        closeMention();
    }

    function closeMention() {
        mentionState.active = false;
        mentionPopup.classList.add('hidden');
    }

    // ========== RENDERING ==========
    function addUserMessage(text) {
        const el = document.createElement('div');
        el.className = 'message user-msg';
        el.innerHTML = `
            <div class="msg-icon">You</div>
            <div class="msg-body">${escapeHtml(text)}</div>
        `;
        chatArea.appendChild(el);
        scrollToBottom();
    }

    function addSystemMessage(text) {
        const el = document.createElement('div');
        el.className = 'message system-msg';
        el.innerHTML = `
            <div class="msg-icon">ℹ️</div>
            <div class="msg-body">${text}</div>
        `;
        chatArea.appendChild(el);
        scrollToBottom();
    }

    function addThinkingMessage(id) {
        const el = document.createElement('div');
        el.className = 'message ai-msg';
        el.id = `msg-${id}`;
        el.innerHTML = `
            <div class="msg-icon">AI</div>
            <div class="msg-body">
                <div class="thinking">
                    <div class="thinking-dots"><span></span><span></span><span></span></div>
                    Thinking...
                </div>
            </div>
        `;
        chatArea.appendChild(el);
        scrollToBottom();
    }

    function renderAIResponse(text, id) {
        const container = document.querySelector(`#msg-${id} .msg-body`);
        if (!container) {
            // Fallback: create new message
            const el = document.createElement('div');
            el.className = 'message ai-msg';
            el.innerHTML = `<div class="msg-icon">AI</div><div class="msg-body"></div>`;
            chatArea.appendChild(el);
            renderResponseContent(el.querySelector('.msg-body'), text, id);
            scrollToBottom();
            return;
        }
        renderResponseContent(container, text, id);
        scrollToBottom();
    }

    function renderResponseContent(container, text, id) {
        container.innerHTML = '';
        
        // If it's an agent edit, add the Review Header
        if (mode === 'agent' && text.includes('```')) {
            const reviewEl = document.createElement('div');
            reviewEl.className = 'inline-review-bar';
            reviewEl.id = `review-${id}`;
            reviewEl.innerHTML = `
                <div class="review-status">🪄 Applied to active file</div>
                <div class="review-actions">
                    <button class="review-btn accept">Accept</button>
                    <button class="review-btn reject">Reject</button>
                </div>
            `;
            
            reviewEl.querySelector('.accept').addEventListener('click', () => acceptEdit(id));
            reviewEl.querySelector('.reject').addEventListener('click', () => rejectEdit(id));
            
            container.appendChild(reviewEl);
        }

        const parts = text.split(/```/);
        const operations = [];

        parts.forEach((part, idx) => {
            if (idx % 2 === 0) {
                // Text: check for deletions
                const deleteRegex = /DELETE File:\s*([^\s\n`*]+)/gi;
                let m;
                while ((m = deleteRegex.exec(part)) !== null) {
                    operations.push({ type: 'delete', path: m[1].replace(/[*?"<>|`]/g, '').trim() });
                }

                if (part.trim()) {
                    const div = document.createElement('div');
                    div.innerHTML = formatText(part).replace(/DELETE File:\s*([^\s\n`*]+)/gi, (match, path) => {
                        const cleanPath = path.replace(/[*?"<>|`]/g, '').trim();
                        return `
                            <div class="delete-block">
                                <span>🗑️ AI wants to delete: <code>${cleanPath}</code></span>
                                <button class="code-action-btn delete-btn" onclick="deleteFile(this, '${cleanPath}')">Delete</button>
                            </div>
                        `;
                    });
                    container.appendChild(div);
                }
            } else {
                // Code block
                const lines = part.split('\n');
                const langLine = lines[0].trim();
                const lang = langLine.split(/\s+/)[0] || 'code';
                const code = lines.slice(1).join('\n').trim();

                const prevText = parts[idx - 1] || '';
                const fileMatch = prevText.match(/(?:File|Path|Filename):\s*([^\s\n`*]+)/i);
                let suggestedPath = fileMatch ? fileMatch[1].replace(/[*?"<>|`]/g, '').trim() : null;

                if (!suggestedPath) {
                    const extra = langLine.substring(lang.length).trim();
                    if (extra && extra.includes('.') && !extra.includes(' ')) {
                        suggestedPath = extra.replace(/[*?"<>|`]/g, '');
                    }
                }

                if (!suggestedPath) {
                    const firstLines = code.split('\n').slice(0, 3);
                    for (const line of firstLines) {
                        const m = line.trim().match(/^(?:\/\/|\/\*|<!--|#)\s*(?:file(?:name|path)?:\s*)?([a-zA-Z0-9_\-\./\\]+\.[a-zA-Z0-9]+)\s*(?:\*\/|-->)?$/i);
                        if (m) {
                            suggestedPath = m[1].replace(/[*?"<>|`]/g, '').trim();
                            break;
                        }
                    }
                }

                if (suggestedPath) {
                    operations.push({ type: 'edit', path: suggestedPath, content: code });
                }

                const block = document.createElement('div');
                block.className = 'code-block';
                block.innerHTML = `
                    <div class="code-header">
                        <div>
                            <span class="code-lang">${escapeHtml(lang)}</span>
                            ${suggestedPath ? `<span class="code-path">${escapeHtml(suggestedPath)}</span>` : ''}
                        </div>
                        <div class="code-actions">
                            <button class="code-action-btn copy-btn" data-code="${btoa(unescape(encodeURIComponent(code)))}">Copy</button>
                            ${suggestedPath ? `<button class="code-action-btn apply-btn" data-path="${suggestedPath}" data-code="${btoa(unescape(encodeURIComponent(code)))}">Apply</button>` : ''}
                        </div>
                    </div>
                    <div class="code-content">${escapeHtml(code)}</div>
                `;

                // Event listeners
                block.querySelector('.copy-btn').onclick = function () {
                    const decoded = decodeURIComponent(escape(atob(this.dataset.code)));
                    navigator.clipboard.writeText(decoded);
                    this.textContent = 'Copied!';
                    setTimeout(() => this.textContent = 'Copy', 1500);
                };

                if (suggestedPath) {
                    block.querySelector('.apply-btn').onclick = function () {
                        const decoded = decodeURIComponent(escape(atob(this.dataset.code)));
                        vscode.postMessage({ type: 'propose-change', path: this.dataset.path, content: decoded });
                        this.textContent = 'Applying...';
                        this.disabled = true;
                    };
                }

                container.appendChild(block);
            }
        });

        // Add "Apply All" at the top if multiple operations
        if (operations.length > 1) {
            const batchEl = document.createElement('div');
            batchEl.className = 'batch-actions';
            batchEl.innerHTML = `
                <button class="apply-all-btn" onclick="applyAll(this)" data-ops="${btoa(unescape(encodeURIComponent(JSON.stringify(operations))))}">
                    Apply All (${operations.length} changes)
                </button>`;
            container.prepend(batchEl);
        }
    }

    window.deleteFile = (btn, path) => {
        btn.innerText = 'Deleting...';
        btn.disabled = true;
        vscode.postMessage({ type: 'delete-file', path });
    };

    window.applyAll = (btn) => {
        const ops = JSON.parse(decodeURIComponent(escape(atob(btn.dataset.ops))));
        vscode.postMessage({ type: 'apply-batch', ops });
        btn.innerText = 'Applying all...';
        btn.disabled = true;
    };

    function renderAIError(message, id) {
        const container = document.querySelector(`#msg-${id} .msg-body`);
        const errHtml = `
            <div class="error-container">
                <span class="error-text">⚠️ Error: ${escapeHtml(message)}</span>
                <button class="retry-btn" data-id="${id}">Retry</button>
            </div>
        `;
        if (container) {
            container.innerHTML = errHtml;
            container.querySelector('.retry-btn').onclick = retryMessage;
        } else {
            addSystemMessage(`⚠️ Error: ${escapeHtml(message)}`);
        }
    }

    function retryMessage() {
        if (!lastRequest) return;
        
        // Remove old error message if it exists
        const oldMsg = document.getElementById(`msg-${lastRequest.id}`);
        if (oldMsg) oldMsg.remove();

        const newId = Date.now().toString();
        lastRequest.id = newId;
        addThinkingMessage(newId);
        
        vscode.postMessage(lastRequest);
    }

    function handleContextData(data) {
        if (data) {
            addSystemMessage(`📎 Context loaded: <code>${data.file}</code>${data.selection ? ' (with selection)' : ''}`);
        }
    }

    function handleFileContent(content, path) {
        addSystemMessage(`📄 File loaded for context: <code>${path}</code>`);
    }

    function acceptEdit(id) {
        const bar = document.getElementById(`review-${id}`);
        if (bar) bar.innerHTML = '<div class="review-status success">✅ Changes Accepted</div>';
        vscode.postMessage({ type: 'accept-edit', id });
    }

    function rejectEdit(id) {
        const bar = document.getElementById(`review-${id}`);
        if (bar) bar.innerHTML = '<div class="review-status rejected">❌ Changes Reverted</div>';
        vscode.postMessage({ type: 'reject-edit', id });
    }

    // Expose to window for legacy onclick compatibility if needed
    window.acceptEdit = acceptEdit;
    window.rejectEdit = rejectEdit;

    function markResponseAsApplied(id, path) {
        // Logic already handled by renderResponseContent's check, 
        // but this could be used for further UI state updates.
    }

    // ========== UTILITIES ==========
    function escapeHtml(str) {
        const div = document.createElement('div');
        div.textContent = str;
        return div.innerHTML;
    }

    function formatText(text) {
        return text
            .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
            .replace(/`([^`]+)`/g, '<code>$1</code>')
            .replace(/\n/g, '<br>');
    }

    function scrollToBottom() {
        requestAnimationFrame(() => {
            chatArea.scrollTop = chatArea.scrollHeight;
        });
    }
})();
