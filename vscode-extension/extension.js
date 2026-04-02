const vscode = require('vscode');
const path = require('path');
const http = require('http');
const https = require('https');

const AGENT_CAPABLE_FAMILIES = ['llama3', 'mistral', 'gpt', 'codellama', 'phi', 'qwen', 'deepseek', 'gemma'];

function activate(context) {
    const diffProvider = new AiMirrorDiffProvider();
    context.subscriptions.push(
        vscode.workspace.registerTextDocumentContentProvider('aimirror', diffProvider)
    );

    const provider = new AntigravitySidebarProvider(context);
    provider._diffProvider = diffProvider;
    context.subscriptions.push(
        vscode.window.registerWebviewViewProvider('ai-mirror.chatView', provider, {
            webviewOptions: {
                retainContextWhenHidden: true // Keep history alive during tab switches
            }
        })
    );
}

class AiMirrorDiffProvider {
    constructor() {
        this._content = new Map(); // uriString -> text
        this._onDidChange = new vscode.EventEmitter();
        this.onDidChange = this._onDidChange.event;
    }

    setContent(uri, text) {
        this._content.set(uri.toString(), text || '');
        this._onDidChange.fire(uri);
    }

    provideTextDocumentContent(uri) {
        return this._content.get(uri.toString()) || '';
    }
}

class AntigravitySidebarProvider {
    constructor(context) {
        this._context = context;
        this._pendingEdits = new Map(); // backward-compat for old single-file undo
        this._undoStack = new Map(); // opId -> undoEntry
        this._activeRequests = new Map();
        this._diffProvider = null;
        this._lastWarmModel = null;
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

    _getWorkspaceRoot() {
        const folders = vscode.workspace.workspaceFolders;
        if (!folders || folders.length === 0) return null;
        return folders[0].uri;
    }

    _normalizeRelPath(inputPath) {
        let clean = (inputPath || '').toString().trim().replace(/^[\/\\]+/, '');
        if (!clean) return null;
        if (clean.includes('..')) return null;

        // HARDEN: If AI provides an absolute path (e.g. /home/stark/Downloads/...), 
        // try to "dock" it by stripping the root.
        const rootUri = this._getWorkspaceRoot();
        if (rootUri) {
            const rootFsPath = rootUri.fsPath;
            // Check both /home/stark... and home/stark...
            const absVariants = [inputPath.trim(), '/' + inputPath.trim()];
            for (const abs of absVariants) {
                if (abs.startsWith(rootFsPath)) {
                    const relative = abs.substring(rootFsPath.length).replace(/^[\\\/]+/, '');
                    if (relative) return relative;
                }
            }
        }
        
        return clean;
    }

    _uriForRelPath(relPath) {
        const rootUri = this._getWorkspaceRoot();
        if (!rootUri) return null;
        const clean = this._normalizeRelPath(relPath);
        if (!clean) return null;
        return vscode.Uri.joinPath(rootUri, clean);
    }

    async _readTextFile(fileUri) {
        const data = await vscode.workspace.fs.readFile(fileUri);
        return Buffer.from(data).toString('utf8');
    }

    async _exists(fileUri) {
        try {
            await vscode.workspace.fs.stat(fileUri);
            return true;
        } catch {
            return false;
        }
    }

    async _ensureParentDir(fileUri) {
        const parent = vscode.Uri.joinPath(fileUri, '..');
        await vscode.workspace.fs.createDirectory(parent);
    }

    async _writeTextFile(fileUri, content) {
        await this._ensureParentDir(fileUri);
        await vscode.workspace.fs.writeFile(fileUri, Buffer.from(content || '', 'utf8'));
    }

    _relFromUri(fileUri) {
        const rootUri = this._getWorkspaceRoot();
        if (!rootUri) return fileUri.fsPath;
        return vscode.workspace.asRelativePath(fileUri, false);
    }

    _extractMentions(prompt) {
        if (!prompt || typeof prompt !== 'string') return [];
        const matches = prompt.match(/@([^\s]+)/g) || [];
        return matches.map(m => m.slice(1)).filter(Boolean);
    }

    async _readMentionedFiles(prompt) {
        const rootUri = this._getWorkspaceRoot();
        if (!rootUri) return '';

        const mentions = this._extractMentions(prompt);
        if (mentions.length === 0) return '';

        const parts = [];
        for (const mention of mentions) {
            // Only allow workspace-relative paths (no absolute paths)
            const clean = mention.trim().replace(/^\//, '');
            if (!clean || clean.includes('..')) continue;

            try {
                const fileUri = vscode.Uri.joinPath(rootUri, clean);
                const data = await vscode.workspace.fs.readFile(fileUri);
                const content = Buffer.from(data).toString('utf8');
                parts.push(`--- [FILE: ${clean}] ---\n${content}`);
            } catch (e) {
                // Silently ignore missing/unreadable mentions to avoid breaking chat UX
            }
        }

        return parts.join('\n\n');
    }

    async _listWorkspaceFiles() {
        const rootUri = this._getWorkspaceRoot();
        if (!rootUri) return [];

        // Keep it fast: exclude heavy/common dirs
        const files = await vscode.workspace.findFiles(
            '**/*',
            '{**/node_modules/**,**/.git/**,**/dist/**,**/build/**,**/.next/**,**/out/**,**/coverage/**,**/vector_store_local/**,**/chroma/**}'
        );
        return files
            .map(u => vscode.workspace.asRelativePath(u, false))
            .filter(p => p && !p.endsWith('/'))
            .slice(0, 5000);
    }

    async _listWorkspaceDirs() {
        const rootUri = this._getWorkspaceRoot();
        if (!rootUri) return [];

        const uris = await vscode.workspace.findFiles(
            '**/*',
            '{**/node_modules/**,**/.git/**,**/dist/**,**/build/**,**/.next/**,**/out/**,**/coverage/**,**/vector_store_local/**,**/chroma/**}'
        );

        const dirs = new Set();
        for (const u of uris) {
            const rel = vscode.workspace.asRelativePath(u, false);
            const dir = rel.includes('/') ? rel.split('/').slice(0, -1).join('/') : '';
            if (dir) dirs.add(dir);
        }
        return Array.from(dirs).sort().slice(0, 2000);
    }

    async _getOpenFilesContext() {
        const rootUri = this._getWorkspaceRoot();
        if (!rootUri) return '';

        const editors = vscode.window.visibleTextEditors || [];
        const parts = [];

        for (const ed of editors) {
            const doc = ed.document;
            if (!doc || doc.isUntitled) continue;
            // Only include workspace files
            const rel = vscode.workspace.asRelativePath(doc.uri, false);
            if (!rel || rel.includes('..')) continue;
            const text = doc.getText();
            if (!text) continue;
            parts.push(`--- [OPEN FILE: ${rel}] ---\n${text}`);
        }

        // Hard cap to avoid huge payloads
        const joined = parts.join('\n\n');
        return joined.length > 200_000 ? joined.slice(0, 200_000) + '\n\n[TRUNCATED]' : joined;
    }

    async _getFolderTreeContext() {
        const files = await this._listWorkspaceFiles();
        if (!files || files.length === 0) return '';

        // Build a simple tree up to a few levels
        const maxLines = 250;
        const maxDepth = 4;
        const root = {};

        for (const f of files) {
            const parts = f.split('/').filter(Boolean);
            let node = root;
            for (let i = 0; i < Math.min(parts.length, maxDepth); i++) {
                const key = parts[i];
                node[key] = node[key] || {};
                node = node[key];
            }
        }

        const lines = [];
        function walk(node, prefix, depth) {
            const keys = Object.keys(node).sort();
            for (let i = 0; i < keys.length; i++) {
                if (lines.length >= maxLines) return;
                const k = keys[i];
                const isLast = i === keys.length - 1;
                const branch = isLast ? '└─ ' : '├─ ';
                lines.push(prefix + branch + k);
                if (depth + 1 < maxDepth) {
                    const nextPrefix = prefix + (isLast ? '   ' : '│  ');
                    walk(node[k], nextPrefix, depth + 1);
                }
            }
        }
        walk(root, '', 0);

        return `WORKSPACE TREE (depth<=${maxDepth}, lines<=${maxLines}):\n` + lines.join('\n');
    }

    async _handleMessage(msg, webview) {
        const config = vscode.workspace.getConfiguration('aiMirror');
        // PREFERENCE: Try Port 3000 (Master) first, then Port 4000 (Sub)
        let serverUrl = config.get('serverUrl');
        if (!serverUrl) serverUrl = 'http://127.0.0.1:4000'; // Standardized to Port 4000

        switch (msg.type) {
            case 'init':
                webview.postMessage({ 
                    type: 'init-data', 
                    root: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || 'No workspace',
                    autoApply: !!config.get('autoApply')
                });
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

            case 'warmup-model':
                try {
                    const name = msg.model ? String(msg.model) : null;
                    await this._warmupModel(serverUrl, name);
                    webview.postMessage({ type: 'warmup-complete', model: name });
                } catch (e) {
                    webview.postMessage({ type: 'warmup-complete', model: msg.model, error: e.message });
                }
                break;

            case 'list-files':
                try {
                    const items = await this._listWorkspaceFiles();
                    webview.postMessage({ type: 'files-listed', data: items });
                } catch (e) {
                    webview.postMessage({ type: 'files-listed', data: [] });
                }
                break;

            case 'list-dirs':
                try {
                    const items = await this._listWorkspaceDirs();
                    webview.postMessage({ type: 'dirs-listed', data: items });
                } catch (e) {
                    webview.postMessage({ type: 'dirs-listed', data: [] });
                }
                break;

            case 'get-open-files-context':
                try {
                    const context = await this._getOpenFilesContext();
                    webview.postMessage({ type: 'open-files-context', context });
                } catch (e) {
                    webview.postMessage({ type: 'open-files-context', context: '', error: e.message });
                }
                break;

            case 'get-folder-tree-context':
                try {
                    const context = await this._getFolderTreeContext();
                    webview.postMessage({ type: 'folder-tree-context', context });
                } catch (e) {
                    webview.postMessage({ type: 'folder-tree-context', context: '', error: e.message });
                }
                break;

            case 'ask-ai':
                try {
                    // ACTION: Tell user which server we are using
                    vscode.window.setStatusBarMessage(`📡 AI Mirror: Connecting to ${serverUrl}...`, 3000);
                    
                    let fullResponse = '';
                    const mentionContext = await this._readMentionedFiles(msg.prompt);
                    await this._streamPost(`${serverUrl}/ai/ask-stream`, JSON.stringify({
                        prompt: msg.prompt,
                        mode: msg.mode,
                        model: msg.model,
                        context: [msg.context, mentionContext].filter(Boolean).join('\n\n')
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

            // ===========================
            // Backward-compatible actions
            // ===========================
            case 'apply-edit': {
                console.log(`[AGENT] Received apply-edit request. Registry Code: ${!!msg.code}`);
                // Old behavior: apply to active editor. Keep it, but route through the ops engine.
                const editor = vscode.window.activeTextEditor;
                if (!editor) {
                    vscode.window.showErrorMessage('❌ No active editor. Open the file you want to modify, then click Accept again.');
                    break;
                }
                const rel = this._relFromUri(editor.document.uri);
                const opId = `op-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
                await this._applyOps([{ opId, type: 'edit_file', path: rel, patch: msg.code }], webview, { openAfter: true });
                break;
            }

            case 'create-file': {
                console.log(`[AGENT] Received create-file request for: ${msg.path}. Code size: ${msg.code?.length || 0}`);
                const cleanPath = this._normalizeRelPath(msg.path);
                if (!cleanPath) {
                    vscode.window.showErrorMessage('❌ Invalid file path.');
                    break;
                }
                const opId = `op-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
                await this._applyOps([{ opId, type: 'create_file', path: cleanPath, content: msg.code || '' }], webview, { openAfter: true });
                break;
            }

            case 'undo-edit': {
                // Backward compatible: old undo id maps to a stored entry
                try {
                    const entry = this._pendingEdits.get(msg.editId);
                    if (!entry) throw new Error('Unknown editId');
                    await this._writeTextFile(entry.fileUri, entry.originalContent);
                    const doc = await vscode.workspace.openTextDocument(entry.fileUri);
                    await doc.save();
                    this._pendingEdits.delete(msg.editId);
                    webview.postMessage({ type: 'undo-complete', editId: msg.editId, path: entry.relativePath });
                } catch (e) {
                    vscode.window.showErrorMessage(`❌ Undo failed: ${e.message}`);
                }
                break;
            }

            // ===========================
            // New structured operations
            // ===========================
            case 'preview-ops': {
                try {
                    const ops = Array.isArray(msg.ops) ? msg.ops : [];
                    const previews = await this._previewOps(ops);
                    webview.postMessage({ type: 'ops-preview', requestId: msg.requestId, previews });
                } catch (e) {
                    webview.postMessage({ type: 'ops-preview', requestId: msg.requestId, previews: [], error: e.message });
                }
                break;
            }

            case 'apply-ops': {
                try {
                    const ops = Array.isArray(msg.ops) ? msg.ops : [];
                    const result = await this._applyOps(ops, webview, { openAfter: false });
                    webview.postMessage({ type: 'ops-applied', requestId: msg.requestId, result });
                } catch (e) {
                    webview.postMessage({ type: 'ops-applied', requestId: msg.requestId, result: { success: false, error: e.message } });
                }
                break;
            }

            case 'undo-op': {
                try {
                    const opId = (msg.opId || '').toString();
                    await this._undoOp(opId);
                    webview.postMessage({ type: 'op-undone', opId });
                } catch (e) {
                    webview.postMessage({ type: 'op-undone', opId: msg.opId, error: e.message });
                }
                break;
            }

            case 'undo-ops': {
                try {
                    const opIds = Array.isArray(msg.opIds) ? msg.opIds.map(String) : [];
                    for (let i = opIds.length - 1; i >= 0; i--) {
                        const opId = opIds[i];
                        if (!opId) continue;
                        try { await this._undoOp(opId); } catch {}
                    }
                    webview.postMessage({ type: 'ops-undone', requestId: msg.requestId, opIds });
                } catch (e) {
                    webview.postMessage({ type: 'ops-undone', requestId: msg.requestId, opIds: [], error: e.message });
                }
                break;
            }

            case 'open-diff': {
                try {
                    const { title, beforeText, afterText } = msg || {};
                    const left = vscode.Uri.parse(`aimirror:/before?ts=${Date.now()}&k=${Math.random().toString(36).slice(2, 9)}`);
                    const right = vscode.Uri.parse(`aimirror:/after?ts=${Date.now()}&k=${Math.random().toString(36).slice(2, 9)}`);
                    if (this._diffProvider) {
                        this._diffProvider.setContent(left, (beforeText || '').toString());
                        this._diffProvider.setContent(right, (afterText || '').toString());
                    }
                    await vscode.commands.executeCommand('vscode.diff', left, right, title || 'AI Mirror Review');
                } catch (e) {
                    vscode.window.showErrorMessage(`❌ Failed to open diff: ${e.message}`);
                }
                break;
            }
        }
    }

    async _warmupModel(serverUrl, modelName) {
        const desired = modelName ? String(modelName) : null;
        if (desired && this._lastWarmModel === desired) return;
        this._lastWarmModel = desired || this._lastWarmModel;

        try {
            await this._httpPost(`${serverUrl}/ai/warmup`, JSON.stringify({ model: desired || undefined }), 120000);
        } catch {
            // ignore warmup failures
        }
    }

    _httpPost(url, body, timeoutMs = 30000) {
        return new Promise((resolve, reject) => {
            const lib = url.startsWith('https') ? https : http;
            const parsed = new URL(url);
            const opts = {
                hostname: parsed.hostname,
                port: parsed.port,
                path: parsed.pathname,
                method: 'POST',
                headers: { 'Content-Type': 'application/json' }
            };
            const req = lib.request(opts, (res) => {
                let data = '';
                res.on('data', chunk => data += chunk);
                res.on('end', () => resolve(data));
            });
            req.on('error', reject);
            req.setTimeout(timeoutMs, () => { req.destroy(); reject(new Error('POST timeout')); });
            req.write(body || '');
            req.end();
        });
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

    async _previewOps(ops) {
        const previews = [];
        for (const op of ops) {
            const type = (op && op.type) ? op.type : 'unknown';
            const opId = (op && op.opId) ? op.opId : `op-${Math.random().toString(36).slice(2, 9)}`;
            const relPath = op && op.path ? this._normalizeRelPath(op.path) : null;

            if (type === 'edit_file') {
                const fileUri = relPath ? this._uriForRelPath(relPath) : null;
                if (!fileUri) {
                    previews.push({ opId, type, path: op.path, ok: false, error: 'Invalid path' });
                    continue;
                }
                const exists = await this._exists(fileUri);
                if (!exists) {
                    previews.push({ opId, type, path: relPath, ok: false, error: 'File not found' });
                    continue;
                }
                const before = await this._readTextFile(fileUri);
                const after = this._applySearchReplaceBlocks(before, op.patch || '');
                previews.push({ opId, type, path: relPath, ok: after !== before, before, after });
                continue;
            }

            if (type === 'create_file') {
                const fileUri = relPath ? this._uriForRelPath(relPath) : null;
                if (!fileUri) {
                    previews.push({ opId, type, path: op.path, ok: false, error: 'Invalid path' });
                    continue;
                }
                const exists = await this._exists(fileUri);
                const before = exists ? await this._readTextFile(fileUri) : '';
                const after = (op.content || '').toString();
                previews.push({ opId, type, path: relPath, ok: !exists || before !== after, before, after, existed: exists });
                continue;
            }

            if (type === 'delete_file') {
                const fileUri = relPath ? this._uriForRelPath(relPath) : null;
                if (!fileUri) {
                    previews.push({ opId, type, path: op.path, ok: false, error: 'Invalid path' });
                    continue;
                }
                const exists = await this._exists(fileUri);
                const before = exists ? await this._readTextFile(fileUri) : '';
                previews.push({ opId, type, path: relPath, ok: exists, before, after: '', existed: exists });
                continue;
            }

            if (type === 'mkdir') {
                previews.push({ opId, type, path: relPath || op.path, ok: !!relPath, note: 'Directory will be created.' });
                continue;
            }

            if (type === 'rename_path') {
                const fromRel = this._normalizeRelPath(op.from);
                const toRel = this._normalizeRelPath(op.to);
                previews.push({ opId, type, from: fromRel || op.from, to: toRel || op.to, ok: !!fromRel && !!toRel });
                continue;
            }

            previews.push({ opId, type, path: relPath || op.path, ok: false, error: 'Unsupported op type' });
        }
        return previews;
    }

    async _applyOps(ops, webview, { openAfter }) {
        const applied = [];
        const results = [];

        try {
            for (const op of ops) {
                const opId = (op.opId || `op-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`).toString();
                const type = (op.type || '').toString();

                if (type === 'edit_file') {
                    const rel = this._normalizeRelPath(op.path);
                    if (!rel) throw new Error(`Invalid path for edit_file (${op.path})`);
                    const uri = this._uriForRelPath(rel);
                    if (!uri) throw new Error(`Invalid path for edit_file (${rel})`);
                    const exists = await this._exists(uri);
                    if (!exists) throw new Error(`File not found: ${rel}`);

                    const before = await this._readTextFile(uri);
                    const after = this._applySearchReplaceBlocks(before, op.patch || '');
                    if (after === before) throw new Error(`Patch did not match file: ${rel}`);

                    await this._writeTextFile(uri, after);
                    this._undoStack.set(opId, { type: 'edit_file', uri, before, rel });
                    applied.push(opId);
                    results.push({ opId, type, path: rel, ok: true });

                    if (openAfter) {
                        const doc = await vscode.workspace.openTextDocument(uri);
                        await vscode.window.showTextDocument(doc);
                    }
                    continue;
                }

                if (type === 'create_file') {
                    const rel = this._normalizeRelPath(op.path);
                    if (!rel) throw new Error(`Invalid path for create_file (${op.path})`);
                    const uri = this._uriForRelPath(rel);
                    if (!uri) throw new Error(`Invalid path for create_file (${rel})`);

                    const existed = await this._exists(uri);
                    const before = existed ? await this._readTextFile(uri) : null;
                    const content = (op.content || '').toString();
                    await this._writeTextFile(uri, content);

                    this._undoStack.set(opId, { type: 'create_file', uri, existed, before, rel });
                    applied.push(opId);
                    results.push({ opId, type, path: rel, ok: true });

                    if (openAfter) {
                        const doc = await vscode.workspace.openTextDocument(uri);
                        await vscode.window.showTextDocument(doc);
                    }
                    continue;
                }

                if (type === 'delete_file') {
                    const rel = this._normalizeRelPath(op.path);
                    if (!rel) throw new Error(`Invalid path for delete_file (${op.path})`);
                    const uri = this._uriForRelPath(rel);
                    if (!uri) throw new Error(`Invalid path for delete_file (${rel})`);

                    const existed = await this._exists(uri);
                    if (!existed) throw new Error(`File not found: ${rel}`);
                    const before = await this._readTextFile(uri);
                    await vscode.workspace.fs.delete(uri, { useTrash: true });

                    this._undoStack.set(opId, { type: 'delete_file', uri, before, rel });
                    applied.push(opId);
                    results.push({ opId, type, path: rel, ok: true });
                    continue;
                }

                if (type === 'mkdir') {
                    const rel = this._normalizeRelPath(op.path);
                    if (!rel) throw new Error(`Invalid path for mkdir (${op.path})`);
                    const dirUri = this._uriForRelPath(rel);
                    if (!dirUri) throw new Error(`Invalid path for mkdir (${rel})`);

                    const existed = await this._exists(dirUri);
                    await vscode.workspace.fs.createDirectory(dirUri);
                    this._undoStack.set(opId, { type: 'mkdir', uri: dirUri, existed, rel });
                    applied.push(opId);
                    results.push({ opId, type, path: rel, ok: true });
                    continue;
                }

                if (type === 'rename_path') {
                    const fromRel = this._normalizeRelPath(op.from);
                    const toRel = this._normalizeRelPath(op.to);
                    if (!fromRel || !toRel) throw new Error(`Invalid rename_path (${op.from} -> ${op.to})`);
                    const fromUri = this._uriForRelPath(fromRel);
                    const toUri = this._uriForRelPath(toRel);
                    if (!fromUri || !toUri) throw new Error(`Invalid rename_path (${fromRel} -> ${toRel})`);
                    const fromExists = await this._exists(fromUri);
                    if (!fromExists) throw new Error(`Path not found: ${fromRel}`);
                    const toExists = await this._exists(toUri);
                    if (toExists) throw new Error(`Target already exists: ${toRel}`);

                    await this._ensureParentDir(toUri);
                    await vscode.workspace.fs.rename(fromUri, toUri, { overwrite: false });
                    this._undoStack.set(opId, { type: 'rename_path', fromUri, toUri, fromRel, toRel });
                    applied.push(opId);
                    results.push({ opId, type, from: fromRel, to: toRel, ok: true });
                    continue;
                }

                throw new Error(`Unsupported op type: ${type}`);
            }

            return { success: true, results };
        } catch (e) {
            // Best-effort rollback of already applied ops
            for (let i = applied.length - 1; i >= 0; i--) {
                const opId = applied[i];
                try {
                    await this._undoOp(opId);
                } catch {
                    // swallow rollback errors; we still report original failure
                }
            }
            return { success: false, error: e.message, results };
        }
    }

    async _undoOp(opId) {
        const entry = this._undoStack.get(opId);
        if (!entry) throw new Error('Unknown opId');

        if (entry.type === 'edit_file') {
            await this._writeTextFile(entry.uri, entry.before);
            this._undoStack.delete(opId);
            return;
        }

        if (entry.type === 'create_file') {
            if (entry.existed) {
                await this._writeTextFile(entry.uri, entry.before || '');
            } else {
                await vscode.workspace.fs.delete(entry.uri, { useTrash: true });
            }
            this._undoStack.delete(opId);
            return;
        }

        if (entry.type === 'delete_file') {
            await this._writeTextFile(entry.uri, entry.before || '');
            this._undoStack.delete(opId);
            return;
        }

        if (entry.type === 'mkdir') {
            // If it didn't exist before, remove it. If it existed, do nothing.
            if (!entry.existed) {
                try {
                    await vscode.workspace.fs.delete(entry.uri, { recursive: true, useTrash: true });
                } catch {
                    // ignore if non-empty or fails
                }
            }
            this._undoStack.delete(opId);
            return;
        }

        if (entry.type === 'rename_path') {
            // rename back
            const toExists = await this._exists(entry.toUri);
            if (toExists) {
                await this._ensureParentDir(entry.fromUri);
                await vscode.workspace.fs.rename(entry.toUri, entry.fromUri, { overwrite: false });
            }
            this._undoStack.delete(opId);
            return;
        }

        throw new Error('Unsupported undo type');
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
            req.setTimeout(600000, () => { // Increased to 600s (10min) for local LLM cold starts on 8GB RAM
                req.destroy(); 
                reject(new Error('AI Server Connection Timeout (Ollama model loading/swapping on 8GB RAM). Please ensure your machine has enough free memory and try closing other heavy applications.')); 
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
            <div class="ns-title">
                <div class="ns-title-top">AI Chat</div>
                <div class="ns-title-sub">Workspace-aware agent</div>
            </div>
            <div class="ns-header-actions">
                <button id="ns-settings" class="ns-icon-btn" title="Settings">⚙</button>
            </div>
        </div>
        <div id="scroll-wrapper"><div id="chat-area"></div></div>

        <div id="mention-popup" class="mention-popup hidden"><div id="mention-list"></div></div>

        <div id="ns-input-container">
            <div class="ns-toolbar">
                <div class="ns-toolbar-left">
                    <div class="ns-toggle" role="tablist" aria-label="Mode">
                        <button id="mode-ask" class="ns-toggle-btn active" role="tab" aria-selected="true">Ask</button>
                        <button id="mode-agent" class="ns-toggle-btn" role="tab" aria-selected="false">Agent</button>
                    </div>
                    <select id="model-select" class="ns-dropdown"><option>Loading...</option></select>
                </div>
                <div class="ns-toolbar-right">
                    <button id="attach-open-btn" class="ns-tool-btn" title="Attach open files as context">Attach open</button>
                    <button id="attach-tree-btn" class="ns-tool-btn" title="Attach folder tree as context">Attach tree</button>
                    <div id="attach-status" class="ns-attach-status hidden"></div>
                    <div id="mode-indicator" class="mode-indicator ask">ASK</div>
                </div>
            </div>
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
