document.addEventListener('DOMContentLoaded', () => {
    // VS Code API detection
    const isVsCode = window.isVsCode || false;
    const vscode = isVsCode ? window.vscode : null;

    // UI Elements
    const elements = {
        fileTree: document.getElementById('file-tree'),
        fileSearch: document.getElementById('file-search'),
        activeFilename: document.getElementById('active-filename'),
        saveBtn: document.getElementById('save-btn'),
        chatMessages: document.getElementById('chat-messages'),
        chatInput: document.getElementById('chat-input'),
        sendChatBtn: document.getElementById('send-chat-btn'),
        autoEditBtn: document.getElementById('auto-edit-btn'),
        analyzeUrlBtn: document.getElementById('analyze-url-btn'),
        currentDirPath: document.getElementById('current-dir-path'),
        changeDirBtn: document.getElementById('change-dir-btn'),
        modelSelector: document.getElementById('model-selector'),
        agentModeSwitch: document.getElementById('agent-mode-switch'),
        diffModal: document.getElementById('diff-modal'),
        diffOriginal: document.getElementById('diff-original'),
        diffModified: document.getElementById('diff-modified'),
        diffFilePath: document.getElementById('diff-file-path'),
        acceptDiffBtn: document.getElementById('accept-diff'),
        rejectDiffBtn: document.getElementById('reject-diff'),
        urlModal: document.getElementById('url-modal')
    };

    let state = {
        currentFilePath: null,
        editor: null,
        allFiles: [],
        models: [],
        currentRoot: '',
        agentMode: false,
        pendingChange: null
    };

    // Initialize Monaco (Only if not in VS Code sidebar which might not need it)
    // Actually, in VS Code sidebar, we might just want the chat.
    // However, keeping Monaco for preview/edit within the sidebar is fine.
    require.config({ paths: { vs: 'https://cdnjs.cloudflare.com/ajax/libs/monaco-editor/0.44.0/min/vs' } });
    require(['vs/editor/editor.main'], function () {
        state.editor = monaco.editor.create(document.getElementById('monaco-editor'), {
            value: '',
            language: 'javascript',
            theme: 'vs-dark',
            automaticLayout: true,
            fontSize: 14,
            fontFamily: 'Fira Code',
            padding: { top: 15 }
        });
        init();
    });

    // Core Logic
    async function init() {
        await loadModels();
        await loadFiles();
        updateSystemInfo();
    }

    // Message Listener for VS Code
    if (isVsCode) {
        window.addEventListener('message', event => {
            const message = event.data;
            switch (message.type) {
                case 'files-listed':
                    state.allFiles = message.data;
                    renderFileTree(state.allFiles);
                    break;
                case 'file-read':
                    const extension = message.path.split('.').pop();
                    const langMap = { html: 'html', css: 'css', json: 'json', py: 'python', c: 'c', cpp: 'cpp', js: 'javascript' };
                    monaco.editor.setModelLanguage(state.editor.getModel(), langMap[extension] || 'javascript');
                    state.editor.setValue(message.data);
                    state.currentFilePath = message.path;
                    elements.activeFilename.innerText = message.path;
                    elements.saveBtn.disabled = false;
                    break;
                case 'info':
                    state.currentRoot = message.root;
                    elements.currentDirPath.innerText = state.currentRoot;
                    break;
            }
        });
    }

    async function loadModels() {
        try {
            // Models still come from our local AI Server
            const res = await fetch('http://localhost:3000/ai/models');
            const data = await res.json();
            if (data.success) {
                state.models = data.data;
                elements.modelSelector.innerHTML = state.models.map(m => `<option value="${m.name}">${m.name}</option>`).join('');
            }
        } catch (e) {
            console.error("Failed to load models - Is AI Server running?");
            elements.modelSelector.innerHTML = '<option value="deepseek-coder">deepseek-coder</option>';
        }
    }

    async function loadFiles() {
        if (isVsCode) {
            vscode.postMessage({ type: 'list-files' });
        } else {
            try {
                const res = await fetch('/ai/files');
                const data = await res.json();
                if (data.success) {
                    state.allFiles = data.data;
                    renderFileTree(state.allFiles);
                }
            } catch (err) {
                elements.fileTree.innerHTML = '<div class="loader">Error loading files</div>';
            }
        }
    }

    function renderFileTree(files) {
        elements.fileTree.innerHTML = '';
        files.forEach(file => {
            const item = document.createElement('div');
            item.className = 'file-item';
            item.innerHTML = `<i class="fas fa-file-code"></i> ${file}`;
            item.onclick = () => openFile(file, item);
            elements.fileTree.appendChild(item);
        });
    }

    function updateSystemInfo() {
        if (isVsCode) {
            vscode.postMessage({ type: 'get-info' });
        } else {
            fetch('/ai/project/root', { method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({path: ''}) })
                .then(res => res.json())
                .then(data => {
                    state.currentRoot = data.current;
                    elements.currentDirPath.innerText = state.currentRoot;
                });
        }
    }

    // File Operations
    async function openFile(path, element) {
        document.querySelectorAll('.file-item').forEach(el => el.classList.remove('active'));
        if (element) {
            element.classList.add('active');
        } else {
            const items = document.querySelectorAll('.file-item');
            items.forEach(item => { if (item.innerText.trim().endsWith(path)) item.classList.add('active'); });
        }
        
        if (isVsCode) {
            vscode.postMessage({ type: 'read-file', path });
        } else {
            try {
                elements.activeFilename.innerText = `Loading ${path}...`;
                const res = await fetch(`/ai/file?path=${encodeURIComponent(path)}`);
                const data = await res.json();
                if (data.success) {
                    const extension = path.split('.').pop();
                    const langMap = { html: 'html', css: 'css', json: 'json', py: 'python', c: 'c', cpp: 'cpp', js: 'javascript' };
                    monaco.editor.setModelLanguage(state.editor.getModel(), langMap[extension] || 'javascript');
                    state.editor.setValue(data.data);
                    state.currentFilePath = path;
                    elements.activeFilename.innerText = path;
                    elements.saveBtn.disabled = false;
                }
            } catch (err) { elements.activeFilename.innerText = 'Error loading file'; }
        }
    }

    elements.saveBtn.onclick = async () => {
        if (!state.currentFilePath) return;
        const content = state.editor.getValue();
        if (isVsCode) {
            vscode.postMessage({ type: 'write-file', path: state.currentFilePath, content });
        } else {
            const res = await fetch('/ai/file/save', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ path: state.currentFilePath, content })
            });
            const data = await res.json();
            if (data.success) addMessage('system', `Saved ${state.currentFilePath}`);
        }
    };

    // Chat Logic
    async function sendMessage() {
        const text = elements.chatInput.value.trim();
        if (!text) return;

        addMessage('user', text);
        elements.chatInput.value = '';
        const aiMessageEl = addMessage('ai', 'Thinking...');

        try {
            // Always talk to the local AI Server for processing
            const res = await fetch('http://localhost:3000/ai/ask', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ 
                    prompt: text, 
                    mode: elements.agentModeSwitch.checked ? 'agent' : 'ask',
                    model: elements.modelSelector.value
                })
            });
            const data = await res.json();
            if (data.success) {
                renderAIResponse(aiMessageEl, data.data);
            } else { aiMessageEl.innerText = `Error: ${data.error}`; }
        } catch (err) { 
            aiMessageEl.innerText = 'Could not reach AI Server (http://localhost:3000). Please start it manually.';
        }
    }

    function renderAIResponse(container, text) {
        container.innerHTML = '';
        const parts = text.split(/```/);
        parts.forEach((part, index) => {
            if (index % 2 === 0) {
                const textNode = document.createElement('div');
                textNode.innerHTML = part.replace(/\n/g, '<br>');
                container.appendChild(textNode);
            } else {
                const lines = part.split('\n');
                const lang = lines[0].trim();
                const code = lines.slice(1).join('\n').trim();
                
                const prevPart = parts[index-1];
                const fileMatch = prevPart.match(/File:\s*([^\s\n<]+)/i);
                const suggestedPath = fileMatch ? fileMatch[1].replace(/[:*?"<>|]/g, '') : null;

                const codeBlock = document.createElement('div');
                codeBlock.className = 'chat-code-block';
                codeBlock.innerHTML = `
                    <div class="code-header">
                        <span>${lang} ${suggestedPath ? '(' + suggestedPath + ')' : ''}</span>
                        <button class="apply-btn" onclick="proposeChange('${suggestedPath}', \`${code.replace(/`/g, '\\`')}\`)">
                            <i class="fas fa-magic"></i> Apply
                        </button>
                    </div>
                    <pre>${code}</pre>
                `;
                container.appendChild(codeBlock);
            }
        });
        elements.chatMessages.scrollTop = elements.chatMessages.scrollHeight;
    }

    // Mirror Workflow: Diff Review
    window.proposeChange = async (path, code) => {
        let finalPath = path;
        if (!finalPath || finalPath === 'null') {
            finalPath = prompt("Enter filename to save this code:");
            if (!finalPath) return;
        }

        state.pendingChange = { path: finalPath, content: code };

         if (isVsCode) {
            // In VS Code, we can directly post a message to show a diff or just write
            // For simplicity, we'll use our existing modal for now, or send to VS Code write.
            vscode.postMessage({ type: 'write-file', path: finalPath, content: code });
            addMessage('system', `Requesting change to ${finalPath}...`);
        } else {
            elements.diffFilePath.innerText = finalPath;
            elements.diffModified.innerText = code;

            try {
                const res = await fetch(`/ai/file?path=${encodeURIComponent(finalPath)}`);
                const data = await res.json();
                elements.diffOriginal.innerText = data.success ? data.data : "[New File]";
            } catch (e) { elements.diffOriginal.innerText = "[New File]"; }

            elements.diffModal.style.display = 'flex';
        }
    };

    elements.acceptDiffBtn.onclick = async () => {
        if (!state.pendingChange) return;
        const res = await fetch('/ai/file/save', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: state.pendingChange.path, content: state.pendingChange.content })
        });
        const data = await res.json();
        if (data.success) {
            addMessage('system', `Applied changes to ${state.pendingChange.path}`);
            loadFiles();
            openFile(state.pendingChange.path);
            elements.diffModal.style.display = 'none';
            state.pendingChange = null;
        }
    };

    elements.rejectDiffBtn.onclick = () => {
        elements.diffModal.style.display = 'none';
        state.pendingChange = null;
    };

    // Directory Shifter
    elements.changeDirBtn.onclick = async () => {
        if (isVsCode) return; // Directory handled by VS Code workspace
        const newPath = prompt("Enter full path for project root:", state.currentRoot);
        if (newPath) {
            const res = await fetch('/ai/project/root', {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({path: newPath})
            });
            const data = await res.json();
            if (data.success) {
                state.currentRoot = data.current;
                elements.currentDirPath.innerText = state.currentRoot;
                loadFiles();
            }
        }
    };

    // Helpers
    function addMessage(type, text) {
        const msg = document.createElement('div');
        msg.className = `message ${type}`;
        msg.innerText = text;
        elements.chatMessages.appendChild(msg);
        elements.chatMessages.scrollTop = elements.chatMessages.scrollHeight;
        return msg;
    }

    elements.sendChatBtn.onclick = sendMessage;
    elements.chatInput.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(); } };
});
