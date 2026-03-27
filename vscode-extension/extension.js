const vscode = require('vscode');
const path = require('path');
const fs = require('fs');
const http = require('http');
const https = require('https');

// Agent-capable model families
const AGENT_CAPABLE_FAMILIES = [
    'llama3', 'codellama', 'codegemma', 'starcoder',
    'qwen2.5-coder', 'qwen-coder', 'wizardcoder', 'phind-codellama',
    'magicoder', 'stable-code', 'granite-code', 'codeqwen'
];

function activate(context) {
    console.log('AI Mirror extension activated');

    const provider = new AIMirrorViewProvider(context);

    context.subscriptions.push(
        vscode.window.registerWebviewViewProvider('ai-mirror.chatView', provider, {
            webviewOptions: { retainContextWhenHidden: true }
        })
    );

    context.subscriptions.push(
        vscode.commands.registerCommand('ai-mirror.ask', () => {
            provider.focusAndSetMode('ask');
        }),
        vscode.commands.registerCommand('ai-mirror.agent', () => {
            provider.focusAndSetMode('agent');
        }),
        vscode.commands.registerCommand('ai-mirror.setServerUrl', async () => {
            const url = await vscode.window.showInputBox({
                prompt: 'Enter AI Server URL',
                value: vscode.workspace.getConfiguration('aiMirror').get('serverUrl')
            });
            if (url) {
                await vscode.workspace.getConfiguration('aiMirror').update('serverUrl', url, true);
                vscode.window.showInformationMessage(`AI Server URL set to: ${url}`);
            }
        })
    );
}

class AIMirrorViewProvider {
    constructor(context) {
        this._context = context;
        this._view = null;
        this._pendingEdits = new Map(); // Store original content for rollbacks
    }

    focusAndSetMode(mode) {
        vscode.commands.executeCommand('ai-mirror.chatView.focus');
        if (this._view) {
            this._view.webview.postMessage({ type: 'set-mode', mode });
        }
    }

    resolveWebviewView(webviewView) {
        this._view = webviewView;

        webviewView.webview.options = {
            enableScripts: true,
            localResourceRoots: [vscode.Uri.file(path.join(this._context.extensionPath))]
        };

        webviewView.webview.html = this._getHtml(webviewView.webview);

        webviewView.webview.onDidReceiveMessage(async (msg) => {
            try {
                await this._handleMessage(msg, webviewView.webview);
            } catch (err) {
                webviewView.webview.postMessage({ type: 'error', message: err.message });
            }
        });
    }

    async _handleMessage(msg, webview) {
        switch (msg.type) {
            case 'init': {
                const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || 'No workspace';
                webview.postMessage({ type: 'init-data', root });
                break;
            }

            case 'get-models': {
                const serverUrl = vscode.workspace.getConfiguration('aiMirror').get('serverUrl');
                try {
                    const data = await this._httpGet(`${serverUrl}/ai/models`);
                    const models = JSON.parse(data);
                    if (models.success) {
                        const enriched = models.data.map(name => ({
                            name,
                            agentCapable: AGENT_CAPABLE_FAMILIES.some(f => name.toLowerCase().includes(f))
                        }));
                        webview.postMessage({ type: 'models-loaded', data: enriched });
                    }
                } catch (e) {
                    webview.postMessage({ type: 'models-loaded', data: [
                        { name: 'llama3:8b', agentCapable: true },
                        { name: 'deepseek-coder', agentCapable: false }
                    ]});
                }
                break;
            }

            case 'list-files': {
                const files = await vscode.workspace.findFiles('**/*', '{**/node_modules/**,**/.git/**}', 500);
                const paths = files.map(f => vscode.workspace.asRelativePath(f));
                webview.postMessage({ type: 'files-listed', data: paths });
                break;
            }

            case 'list-dirs': {
                const files = await vscode.workspace.findFiles('**/*', '{**/node_modules/**,**/.git/**}', 500);
                const dirs = new Set();
                files.forEach(f => {
                    const rel = vscode.workspace.asRelativePath(f);
                    const parts = rel.split(/[/\\]/);
                    let current = '';
                    for (let i = 0; i < parts.length - 1; i++) {
                        current = current ? current + '/' + parts[i] : parts[i];
                        dirs.add(current);
                    }
                });
                webview.postMessage({ type: 'dirs-listed', data: Array.from(dirs) });
                break;
            }

            case 'get-context': {
                const editor = vscode.window.activeTextEditor;
                if (editor) {
                    const doc = editor.document;
                    const selection = editor.selection;
                    const selectedText = doc.getText(selection);
                    webview.postMessage({
                        type: 'context-data',
                        data: {
                            file: vscode.workspace.asRelativePath(doc.uri),
                            language: doc.languageId,
                            content: doc.getText(),
                            selection: selectedText || null
                        }
                    });
                } else {
                    webview.postMessage({ type: 'context-data', data: null });
                }
                break;
            }

            case 'read-file': {
                const uri = vscode.Uri.joinPath(vscode.workspace.workspaceFolders[0].uri, msg.path);
                const bytes = await vscode.workspace.fs.readFile(uri);
                webview.postMessage({ type: 'file-content', data: Buffer.from(bytes).toString('utf8'), path: msg.path });
                break;
            }

            case 'ask-ai': {
                const serverUrl = vscode.workspace.getConfiguration('aiMirror').get('serverUrl') || 'http://localhost:4000';
                try {
                    let finalContext = msg.context || '';

                    // Intercept and hydrate @mentions with actual code content securely
                    const refRegex = /\[Referenced file: (.*?)\]/g;
                    let match;
                    while ((match = refRegex.exec(finalContext)) !== null) {
                        const relPath = match[1];
                        try {
                            const wsFolder = vscode.workspace.workspaceFolders?.[0];
                            if (wsFolder) {
                                const uri = vscode.Uri.joinPath(wsFolder.uri, relPath);
                                const bytes = await vscode.workspace.fs.readFile(uri);
                                const content = Buffer.from(bytes).toString('utf8');
                                finalContext = finalContext.replace(
                                    match[0],
                                    `\nFile: ${relPath}\nCode:\n${content}\n`
                                );
                            }
                        } catch (e) {
                            finalContext = finalContext.replace(match[0], `[Error reading file: ${relPath}]`);
                        }
                    }

                    // Auto-attach Active Editor if no explicit @mention was provided
                    if (!finalContext) {
                        const editor = vscode.window.activeTextEditor;
                        // Avoid using logs/output panels as "Active Editors"
                        if (editor && editor.document && editor.document.uri.scheme === 'file') {
                            const doc = editor.document;
                            const selection = editor.selection;
                            const selectedText = !selection.isEmpty ? doc.getText(selection) : null;
                            
                            finalContext = `--- Active File: ${vscode.workspace.asRelativePath(doc.uri)} ---\n`;
                            if (selectedText) {
                                finalContext += `[SELECTED CODE]\n${selectedText}\n`;
                            } else {
                                finalContext += doc.getText();
                            }
                        }
                    }

                    const body = JSON.stringify({
                        prompt: msg.prompt,
                        mode: msg.mode,
                        model: msg.model,
                        context: finalContext
                    });
                    const data = await this._httpPost(`${serverUrl}/ai/ask`, body);
                    const result = JSON.parse(data);

                    if (result.success && msg.mode === 'agent') {
                        let cleanedCode = result.data.trim();
                        if (cleanedCode.includes('```')) {
                            const codeMatch = cleanedCode.match(/```[a-z]*\n([\s\S]*?)(?:```|$)/i);
                            if (codeMatch && codeMatch[1]) cleanedCode = codeMatch[1].trim();
                        }

                        const editor = vscode.window.activeTextEditor;
                        if (cleanedCode && editor && editor.document.uri.scheme === 'file') {
                            const doc = editor.document;
                            const filePath = vscode.workspace.asRelativePath(doc.uri);
                            const originalContent = doc.getText();

                            // 1. Immediately apply to editor
                            const success = await editor.edit(editBuilder => {
                                const fullRange = new vscode.Range(doc.positionAt(0), doc.positionAt(originalContent.length));
                                editBuilder.replace(fullRange, cleanedCode);
                            });

                            if (success) {
                                // 2. Store for rollback
                                this._pendingEdits.set(msg.id, { filePath, originalContent });
                                console.log(`[AI Auto-Apply] Immediately applied to ${filePath}`);
                                
                                // 3. Notify webview to show review buttons inside the chat message
                                webview.postMessage({ type: 'ai-response-applied', id: msg.id, filePath });
                            }
                        }
                    }

                    if (!result.success) {
                        // Server returned an error (e.g. Ollama unreachable)
                        const errMsg = result.error || 'Unknown error from AI server';
                        webview.postMessage({ type: 'ai-error', message: errMsg, id: msg.id });
                    } else {
                        webview.postMessage({ type: 'ai-response', data: result.data, id: msg.id });
                    }
                } catch (e) {
                    // Network error reaching the local Express server
                    let errMsg = e.message;
                    if (e.code === 'ECONNREFUSED' || errMsg.includes('ECONNREFUSED')) {
                        errMsg = `Cannot reach AI server at ${serverUrl}. Make sure "node server.js" is running.`;
                    }
                    webview.postMessage({ type: 'ai-error', message: errMsg, id: msg.id });
                }
                break;
            }

            case 'accept-edit': {
                const edit = this._pendingEdits.get(msg.id);
                if (edit) {
                    const wsFolder = vscode.workspace.workspaceFolders?.[0];
                    if (wsFolder) {
                        const fileUri = vscode.Uri.joinPath(wsFolder.uri, edit.filePath);
                        const doc = await vscode.workspace.openTextDocument(fileUri);
                        await doc.save();
                        vscode.window.showInformationMessage(`Changes to ${edit.filePath} saved.`);
                    }
                }
                this._pendingEdits.delete(msg.id);
                break;
            }

            case 'reject-edit': {
                const edit = this._pendingEdits.get(msg.id);
                if (edit) {
                    const wsFolder = vscode.workspace.workspaceFolders?.[0];
                    if (wsFolder) {
                        const fileUri = vscode.Uri.joinPath(wsFolder.uri, edit.filePath);
                        const doc = await vscode.workspace.openTextDocument(fileUri);
                        const editor = await vscode.window.showTextDocument(doc);
                        await editor.edit(editBuilder => {
                            const fullRange = new vscode.Range(doc.positionAt(0), doc.getText().length);
                            editBuilder.replace(fullRange, edit.originalContent);
                        });
                        await doc.save();
                        this._pendingEdits.delete(msg.id);
                        vscode.window.showInformationMessage(`Changes to ${edit.filePath} rejected and rolled back.`);
                    }
                }
                break;
            }

            case 'propose-change': {
                await this._showDiff(msg.path, msg.content, webview);
                break;
            }

            case 'delete-file': {
                await this._handleDelete(msg.path, webview);
                break;
            }

            case 'apply-batch': {
                const wsFolder = vscode.workspace.workspaceFolders?.[0];
                if (!wsFolder) break;
                const autoApply = vscode.workspace.getConfiguration('aiMirror').get('autoApply');
                
                const rollbacks = [];
                const newFiles = [];
                let hasEdits = false;
                
                for (const op of msg.ops) {
                    if (op.type === 'edit') {
                        hasEdits = true;
                        const cleanPath = op.path.replace(/\\/g, '/').replace(/^\/+/, '').replace(/^\.\//, '');
                        const fileUri = vscode.Uri.joinPath(wsFolder.uri, cleanPath);
                        
                        let originalContent = null;
                        try {
                            const bytes = await vscode.workspace.fs.readFile(fileUri);
                            originalContent = Buffer.from(bytes).toString('utf8');
                        } catch {
                            newFiles.push(fileUri);
                        }
                        
                        if (originalContent !== null) rollbacks.push({ uri: fileUri, content: originalContent });
                        
                        const dir = vscode.Uri.joinPath(wsFolder.uri, path.dirname(cleanPath));
                        await vscode.workspace.fs.createDirectory(dir);
                        await vscode.workspace.fs.writeFile(fileUri, Buffer.from(op.content, 'utf8'));
                        
                        webview.postMessage({ type: 'change-applied', path: op.path });
                        
                        vscode.workspace.openTextDocument(fileUri).then(doc => {
                            vscode.window.showTextDocument(doc, { preview: false, preserveFocus: true });
                        });
                    } else if (op.type === 'delete') {
                        await this._handleDelete(op.path, webview);
                    }
                }
                
                if (hasEdits && !autoApply) {
                    const action = await vscode.window.showInformationMessage(
                        `Applied ${msg.ops.length} changes. Keep them?`, 
                        'Accept All', 'Reject All'
                    );
                    
                    if (action === 'Reject All') {
                        for (const uri of newFiles) {
                            try { await vscode.workspace.fs.delete(uri); } catch(e){}
                        }
                        for (const rb of rollbacks) {
                            try { await vscode.workspace.fs.writeFile(rb.uri, Buffer.from(rb.content, 'utf8')); } catch(e){}
                        }
                        vscode.window.showInformationMessage(`All changes rejected and rolled back.`);
                        for (const op of msg.ops) {
                            if (op.type === 'edit') webview.postMessage({ type: 'change-rejected', path: op.path });
                        }
                    } else if (action === 'Accept All') {
                        vscode.window.showInformationMessage(`All changes accepted.`);
                    }
                }
                break;
            }
        }
    }

    async _showDiff(filePath, newContent, webview) {
        const wsFolder = vscode.workspace.workspaceFolders?.[0];
        if (!wsFolder) return;

        // Sanitize path: remove leading slashes, dots, and convert backslashes
        const cleanPath = filePath.replace(/\\/g, '/').replace(/^\/+/, '').replace(/^\.\//, '');
        const fileUri = vscode.Uri.joinPath(wsFolder.uri, cleanPath);
        const autoApply = vscode.workspace.getConfiguration('aiMirror').get('autoApply');
        
        let originalContent = '';
        let isNew = false;
        try {
            const bytes = await vscode.workspace.fs.readFile(fileUri);
            originalContent = Buffer.from(bytes).toString('utf8');
        } catch {
            isNew = true;
        }

        const applyDirectly = async () => {
            const dir = vscode.Uri.joinPath(wsFolder.uri, path.dirname(filePath));
            await vscode.workspace.fs.createDirectory(dir);
            await vscode.workspace.fs.writeFile(fileUri, Buffer.from(newContent, 'utf8'));
            webview.postMessage({ type: 'change-applied', path: filePath });
            
            // Focus the editor
            const doc = await vscode.workspace.openTextDocument(fileUri);
            await vscode.window.showTextDocument(doc);
            
            if (!autoApply) {
                const action = await vscode.window.showInformationMessage(
                    `${isNew ? 'Created' : 'Updated'} ${filePath}. Keep changes?`, 
                    'Accept', 'Reject'
                );
                
                if (action === 'Reject') {
                    if (isNew) {
                        await vscode.workspace.fs.delete(fileUri);
                    } else {
                        await vscode.workspace.fs.writeFile(fileUri, Buffer.from(originalContent, 'utf8'));
                    }
                    webview.postMessage({ type: 'change-rejected', path: filePath });
                    vscode.window.showInformationMessage(`Changes to ${filePath} rejected and rolled back.`);
                } else if (action === 'Accept') {
                    vscode.window.showInformationMessage(`Changes to ${filePath} accepted.`);
                }
            }
        };

        if (autoApply) {
            await applyDirectly();
            return;
        }

        // Inline Review Flow (Write directly, then ask to keep)
        await applyDirectly();
    }

    async _handleDelete(filePath, webview) {
        const wsFolder = vscode.workspace.workspaceFolders?.[0];
        if (!wsFolder) return;
        const fileUri = vscode.Uri.joinPath(wsFolder.uri, filePath);
        const autoApply = vscode.workspace.getConfiguration('aiMirror').get('autoApply');

        const doDelete = async () => {
            await vscode.workspace.fs.delete(fileUri, { recursive: true, useTrash: true });
            webview.postMessage({ type: 'change-applied', path: filePath, action: 'deleted' });
            if (!autoApply) vscode.window.showInformationMessage(`Deleted ${filePath}`);
        };

        if (autoApply) {
            await doDelete();
        } else {
            const action = await vscode.window.showWarningMessage(
                `AI wants to DELETE: ${filePath}`, 'Delete', 'Cancel'
            );
            if (action === 'Delete') await doDelete();
        }
    }

    _httpGet(url) {
        return new Promise((resolve, reject) => {
            const lib = url.startsWith('https') ? https : http;
            lib.get(url, (res) => {
                let data = '';
                res.on('data', chunk => data += chunk);
                res.on('end', () => resolve(data));
            }).on('error', reject);
        });
    }

    _httpPost(url, body) {
        return new Promise((resolve, reject) => {
            const lib = url.startsWith('https') ? https : http;
            const parsed = new URL(url);
            const opts = {
                hostname: parsed.hostname,
                port: parsed.port,
                path: parsed.pathname,
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
                timeout: 300000 // 5-minute timeout for heavy local LLM processing
            };
            const req = lib.request(opts, (res) => {
                let data = '';
                res.on('data', chunk => data += chunk);
                res.on('end', () => resolve(data));
            });
            req.on('timeout', () => {
                req.destroy();
                reject(new Error("Request timed out after 5 minutes! Local AI is overloaded reading this much context. Try asking a smaller question."));
            });
            req.on('error', (err) => {
                if (err.code === 'ECONNREFUSED') {
                    err.message = `Cannot connect to ${url}. Is the AI server running? (node server.js)`;
                }
                reject(err);
            });
            req.write(body);
            req.end();
        });
    }

    _getHtml(webview) {
        const cssPath = vscode.Uri.file(path.join(this._context.extensionPath, 'webview.css'));
        const jsPath = vscode.Uri.file(path.join(this._context.extensionPath, 'webview.js'));
        const cssUri = webview.asWebviewUri(cssPath);
        const jsUri = webview.asWebviewUri(jsPath);
        const nonce = getNonce();

        return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width,initial-scale=1.0">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'; connect-src *;">
    <link href="${cssUri}" rel="stylesheet">
    <title>Neural Studio</title>
</head>
<body>
    <div id="app">
        
        <!-- Premium Neural Studio Header -->
        <div id="ns-header">
            <div class="ns-logo-text">Neural Studio</div>
            <div class="ns-controls">
                <select id="model-select" class="ns-dropdown"><option>Loading...</option></select>
                <div class="ns-toggle">
                    <button id="mode-ask" class="ns-toggle-btn active">ASK</button>
                    <button id="mode-agent" class="ns-toggle-btn">AGENT</button>
                    <span id="mode-indicator" style="display:none;"></span>
                </div>
            </div>
            <div class="ns-spacer"></div>
        </div>

        <div id="scroll-wrapper">
            <!-- Hero Welcome Splash -->
            <div id="ns-welcome">
                <div class="ns-hero-icon">⚡</div>
                <h1>How can we build today?</h1>
                <p>Neural Studio is your high-fidelity partner for architecture, debugging, and creative coding.</p>
                
                <div class="ns-cards">
                    <div class="ns-card" onclick="document.getElementById('chat-input').value='Optimize the current React hook for performance and readability.'; document.getElementById('chat-input').focus();">
                        <div class="ns-card-icon">✨</div>
                        <h3>Refactor Component</h3>
                        <p>Optimize the current React hook for performance and readability.</p>
                    </div>
                    <div class="ns-card" onclick="document.getElementById('chat-input').value='Identify potential vulnerabilities in the authentication middleware.'; document.getElementById('chat-input').focus();">
                        <div class="ns-card-icon">🛡️</div>
                        <h3>Security Audit</h3>
                        <p>Identify potential vulnerabilities in the authentication middleware.</p>
                    </div>
                </div>
            </div>

            <div id="chat-area"></div>
        </div>

        <!-- Premium Inputs -->
        <div id="ns-input-container">
            <div id="mention-popup" class="mention-popup hidden">
                <div class="mention-header">Context</div>
                <div id="mention-list"></div>
            </div>
            
            <div class="ns-input-box">
                <button class="ns-plus-btn">+</button>
                <textarea id="chat-input" placeholder="Ask anything or '/' for commands..." rows="1"></textarea>
                <button id="send-btn" class="ns-send-btn">↑</button>
            </div>
            
            <div class="ns-toolbar">
                <span class="ns-tool-icon">⚙️</span>
                <span class="ns-tool-icon main">⚡</span>
                <span class="ns-tool-icon">✨</span>
                <span class="ns-tool-icon">🧩</span>
            </div>
        </div>

    </div>
    <script nonce="${nonce}" src="${jsUri}"></script>
</body>
</html>`;
    }
}

function getNonce() {
    let text = '';
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    for (let i = 0; i < 32; i++) text += chars.charAt(Math.floor(Math.random() * chars.length));
    return text;
}

function deactivate() {}

module.exports = { activate, deactivate };
