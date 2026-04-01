const vscode = require('vscode');
const path = require('path');
const http = require('http');
const https = require('https');

const AGENT_CAPABLE_FAMILIES = ['llama3', 'mistral', 'gpt', 'codellama', 'phi', 'qwen', 'deepseek', 'gemma'];

function activate(context) {
    const provider = new AntigravitySidebarProvider(context);
    context.subscriptions.push(
        vscode.window.registerWebviewViewProvider('ai-mirror.chatView', provider, {
            webviewOptions: {
                retainContextWhenHidden: true // Keep history alive during tab switches
            }
        })
    );
}

class AntigravitySidebarProvider {
    constructor(context) {
        this._context = context;
        this._pendingEdits = new Map();
        this._activeRequests = new Map();
    }

    resolveWebviewView(webviewView) {
        webviewView.webview.options = { 
            enableScripts: true, 
            localResourceRoots: [this._context.extensionUri],
            retainContextWhenHidden: true
        };
        webviewView.webview.html = this._getHtml(webviewView.webview);
        webviewView.webview.onDidReceiveMessage(msg => this._handleMessage(msg, webviewView.webview));
    }

    async _handleMessage(msg, webview) {
        const config = vscode.workspace.getConfiguration('aiMirror');
        // PREFERENCE: Try Port 3000 (Master) first, then Port 4000 (Sub)
        let serverUrl = config.get('serverUrl');
        if (!serverUrl) serverUrl = 'http://127.0.0.1:4000'; // Standardized to Port 4000

        switch (msg.type) {
            case 'init':
                webview.postMessage({ type: 'init-data', root: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || 'No workspace' });
                break;

            case 'get-models':
                try {
                    const data = await this._httpGet(`${serverUrl}/ai/models`);
                    const res = JSON.parse(data);
                    if (res && res.success && Array.isArray(res.data)) {
                        const enriched = res.data.map(name => ({
                            name,
                            agentCapable: AGENT_CAPABLE_FAMILIES.some(f => name.toLowerCase().includes(f))
                        }));
                        webview.postMessage({ type: 'models-loaded', data: enriched, default: res.default });
                    }
                } catch (e) {
                    // Fallback to verified local list
                    webview.postMessage({ type: 'models-loaded', data: [
                        { name: 'llama3:latest', agentCapable: true },
                        { name: 'gemma:7b', agentCapable: true },
                        { name: 'mistral:latest', agentCapable: true }
                    ], default: 'llama3:latest' });
                }
                break;

            case 'ask-ai':
                try {
                    // ACTION: Tell user which server we are using
                    vscode.window.setStatusBarMessage(`📡 AI Mirror: Connecting to ${serverUrl}...`, 3000);
                    
                    let fullResponse = '';
                    await this._streamPost(`${serverUrl}/ai/ask-stream`, JSON.stringify({
                        prompt: msg.prompt,
                        mode: msg.mode,
                        model: msg.model,
                        context: msg.context
                    }), (chunk) => {
                        fullResponse += chunk;
                        webview.postMessage({ type: 'ai-chunk', chunk, id: msg.id });
                    }, msg.id);
                    webview.postMessage({ type: 'ai-response', data: fullResponse, id: msg.id });
                } catch (e) {
                    const errorDetail = e.message.includes('timeout') ? "Connection Timeout (8GB RAM detected? Ollama may take 2-3 minutes to swap models)" : e.message;
                    vscode.window.showErrorMessage(`❌ AI Connection Failed (${serverUrl}): ${errorDetail}`);
                    webview.postMessage({ type: 'ai-error', message: `Error reaching ${serverUrl}: ${errorDetail}`, id: msg.id });
                }
                break;

            case 'stop-ai':
                if (this._activeRequests.has(msg.id)) {
                    this._activeRequests.get(msg.id).destroy();
                    this._activeRequests.delete(msg.id);
                }
                break;

            case 'apply-edit':
                const editor = vscode.window.activeTextEditor;
                console.log(`[AGENT] Received apply-edit request. Registry Code: ${!!msg.code}`);
                this._handleApplyEdit(msg.code, webview);
                break;

            case 'create-file':
                console.log(`[AGENT] Received create-file request for: ${msg.path}. Code size: ${msg.code?.length || 0}`);
                try {
                    const workspaceFolders = vscode.workspace.workspaceFolders;
                    if (!workspaceFolders) throw new Error("No active workspace found. Open a folder first.");
                    
                    const rootUri = workspaceFolders[0].uri;
                    const cleanPath = msg.path.trim().replace(/^\//, ''); // Ensure no leading slash
                    const fileUri = vscode.Uri.joinPath(rootUri, cleanPath);

                    console.log(`[AGENT] Attempting to create file: ${fileUri.fsPath}`);

                    // ENSURE DIRECTORY: Create folders recursively if they don't exist
                    const pathParts = cleanPath.split('/');
                    if (pathParts.length > 1) {
                        const parentPath = pathParts.slice(0, -1).join('/');
                        const parentUri = vscode.Uri.joinPath(rootUri, parentPath);
                        await vscode.workspace.fs.createDirectory(parentUri);
                    }

                    const uint8 = Buffer.from(msg.code, 'utf8');
                    await vscode.workspace.fs.writeFile(fileUri, uint8);
                    
                    const doc = await vscode.workspace.openTextDocument(fileUri);
                    await vscode.window.showTextDocument(doc);
                    vscode.window.showInformationMessage(`🚀 Successfully created and opened: ${cleanPath}`);
                } catch (e) {
                    console.error(`[AGENT] ❌ Create File Error:`, e.name, e.message);
                    vscode.window.showErrorMessage(`❌ Agent Creation Failed: ${e.message}`);
                }
                break;
        }
    }

    _applySearchReplaceBlocks(original, patch) {
        let result = original;
        const blockRegex = /<<<<<<< SEARCH\n([\s\S]*?)\n=======\n([\s\S]*?)\n>>>>>>> REPLACE/g;
        let match;
        while ((match = blockRegex.exec(patch)) !== null) {
            const search = match[1];
            const replace = match[2];
            if (result.includes(search)) {
                result = result.replace(search, replace);
            }
        }
        return result;
    }

    _httpGet(url) {
        return new Promise((resolve, reject) => {
            const lib = url.startsWith('https') ? https : http;
            const req = lib.get(url, (res) => {
                let data = '';
                res.on('data', chunk => data += chunk);
                res.on('end', () => resolve(data));
            });
            req.on('error', reject);
            req.setTimeout(5000, () => { req.destroy(); reject(new Error('Connection timeout (Server busy or unreachable)')); });
        });
    }

    _streamPost(url, body, onChunk, msgId) {
        return new Promise((resolve, reject) => {
            const lib = url.startsWith('https') ? https : http;
            const parsed = new URL(url);
            const opts = {
                hostname: parsed.hostname, port: parsed.port, path: parsed.pathname, method: 'POST',
                headers: { 'Content-Type': 'application/json' }
            };
            const req = lib.request(opts, (res) => {
                let buffer = '';
                res.on('data', (chunk) => {
                    const lines = (buffer + chunk.toString()).split('\n');
                    buffer = lines.pop();
                    for (const line of lines) {
                        if (line.startsWith('data: ')) {
                            const data = line.substring(6);
                            if (data === '[DONE]') continue;
                            try {
                                const parsedData = JSON.parse(data);
                                if (parsedData.chunk) onChunk(parsedData.chunk);
                                if (parsedData.error) reject(new Error(parsedData.error));
                            } catch (e) {}
                        }
                    }
                });
                res.on('end', () => {
                    this._activeRequests.delete(msgId);
                    resolve();
                });
            });
            req.on('error', (err) => {
                this._activeRequests.delete(msgId);
                reject(err);
            });
            req.setTimeout(300000, () => { // Increased to 300s (5min) for local LLM cold starts
                req.destroy(); 
                reject(new Error('AI Server Connection Timeout (Ollama model loading/swapping on 8GB RAM)')); 
            });
            this._activeRequests.set(msgId, req);
            req.write(body);
            req.end();
        });
    }

    _getHtml(webview) {
        const nonce = getNonce();
        const jsUri = webview.asWebviewUri(vscode.Uri.joinPath(this._context.extensionUri, 'webview.js'));
        const cssUri = webview.asWebviewUri(vscode.Uri.joinPath(this._context.extensionUri, 'webview.css'));
        return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'; connect-src *;">
    <link href="${cssUri}" rel="stylesheet">
    <title>AI Mirror</title>
</head>
<body>
    <div id="app">
        <div id="ns-header">
            <div class="ns-logo-text">Neural Studio</div>
            <select id="model-select" class="ns-dropdown"><option>Loading...</option></select>
            <div class="ns-toggle">
                <button id="mode-ask" class="ns-toggle-btn active">ASK</button>
                <button id="mode-agent" class="ns-toggle-btn">AGENT</button>
            </div>
        </div>
        <div id="scroll-wrapper"><div id="chat-area"></div></div>

        <div id="mention-popup" class="mention-popup hidden"><div id="mention-list"></div></div>

        <div id="ns-input-container">
            <div class="ns-toolbar"><div id="mode-indicator" class="mode-indicator ask">ASK</div></div>
            <div class="ns-input-box">
                <textarea id="chat-input" placeholder="Ask anything... (type @ to mention files)" rows="1"></textarea>
                <div class="ns-action-row">
                    <button id="send-btn" class="ns-send-btn">↑</button>
                    <button id="stop-btn" class="ns-stop-btn hidden">⏹️</button>
                </div>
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
