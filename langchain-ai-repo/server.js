const express = require('express');
const cors = require('cors');
const path = require('path');
const http = require('http');

// EXIT DEBUGGING
process.on('uncaughtException', (err) => { console.error('💥 [CRASH] Uncaught Exception:', err.stack); });
process.on('unhandledRejection', (reason) => { console.error('💥 [CRASH] Unhandled Rejection:', reason); });
process.on('exit', (code) => { console.log(`📡 [EXIT] Process terminated with code: ${code}`); });

// Modular Services
const ragService = require('./services/RagService');
const gitService = require('./services/GitService');
const llmService = require('./services/LlmService');
const fileService = require('./services/FileService');
const migrationService = require('./services/MigrationService');
const aiAgentController = require('./services/aiAgentController');
const modelService = require('./services/ModelService');

// Legacy/Compatibility Services
const retrievalService = require('./services/retrievalService');
const langchainService = require('./services/langchainService');
const indexingService = require('./services/indexingService');
const editService = require('./services/editService');
const vectorStoreService = require('./services/vectorStoreService');

const app = express();
app.use(cors());
app.use(express.json());

const DEBUG_MODE = true;
const REPO_ROOT = path.join(__dirname, '..');

let isIndexed = false;
let indexingPromise = null;

async function ensureIndexed() {
    if (isIndexed) return;
    if (indexingPromise) return indexingPromise;

    indexingPromise = (async () => {
        try {
            console.log(`[STARTUP] Auto-indexing repository: ${REPO_ROOT}`);
            const chunksIndexed = await indexingService.indexRepository(REPO_ROOT);
            isIndexed = true;
            console.log(`[STARTUP] ✅ Auto-index complete! ${chunksIndexed} chunks stored.\n`);
        } catch (err) {
            console.error(`[STARTUP] ❌ Auto-index failed: ${err.message}`);
            isIndexed = true;
        }
        indexingPromise = null;
    })();

    return indexingPromise;
}

// ============================================================
// CORE PROMPT BUILDER — Optimized for Speed
// ============================================================
async function prepareRagPrompt(userQuery, mode = 'ask', extraContext = '', modelInput = null) {
    const modelName = modelInput || await modelService.getDefaultModel();
    let isFileMode = extraContext && extraContext.trim().length > 0;

    // RAPID-PASS: Instant greeting response
    const isGreeting = /^(hi|hello|hey|greetings|morning|afternoon|evening)(\s|$)/i.test(userQuery.trim());
    if (isGreeting) {
        console.log(`[RAPID-PASS] 🚀 Greeting detected. Bypassing RAG.`);
        return { fullPrompt: userQuery, modelName };
    }

    const agentInstruction = `
You are in AGENT MODE. Your goal is to propose workspace changes that can be applied safely.

IMPORTANT BEHAVIOR:
- If the user asks to "create an app/program/script" and no target file is provided, you MUST create a sensible default file (examples: Python -> main.py, Node -> index.js, HTML -> index.html).
- If the user mentions an empty/new folder, create it using MKDIR and then create files within it.
- Do NOT paste large code as plain chat. Prefer CREATE_FILE / EDIT_FILE operations.

Prefer the MULTI-FILE PROTOCOL below. It allows the client to preview, apply, and undo changes per file.

MULTI-FILE PROTOCOL (preferred):

1) EDIT an existing file:
<<<<<<< EDIT_FILE: relative/path.ext
<<<<<<< SEARCH
[exact code from the file]
=======
[your new code]
>>>>>>> REPLACE
>>>>>>> EDIT_FILE

2) CREATE a new file:
<<<<<<< CREATE_FILE: relative/path.ext
[full file content]
>>>>>>> CREATE_FILE

3) DELETE a file:
<<<<<<< DELETE_FILE: relative/path.ext
>>>>>>> DELETE_FILE

4) MAKE a directory:
<<<<<<< MKDIR: relative/path
>>>>>>> MKDIR

5) RENAME a path:
<<<<<<< RENAME_PATH: old/relative/path.ext -> new/relative/path.ext
>>>>>>> RENAME_PATH

STRICT RULES (CRITICAL):
- Use workspace-relative paths only. NEVER use absolute paths (no '/home/...', no '/C:/...').
- The root of the workspace is '.' - all paths must start relative to this.

| Path Type | WRONG (❌) | RIGHT (✅) |
|-----------|------------|------------|
| Absolute  | /home/stark/Downloads/repo/file.js | file.js |
| Subdir    | /home/stark/Downloads/repo/src/app.js | src/app.js |
| Relative  | ./file.js | file.js |

- For SEARCH/REPLACE blocks: the SEARCH text MUST match exactly (including whitespace).
- Keep SEARCH blocks as short as possible while still unique.

BACKWARD COMPATIBILITY (allowed only if you cannot use multi-file):
- You may output plain SEARCH/REPLACE blocks without EDIT_FILE wrappers.
- You may output the legacy CREATE format:
  <<<<<<< CREATE: relative/path.ext
  ...
  >>>>>>> CREATE
`;

    // FAST-PASS: Skip RAG for simple/general prompts to avoid slow embeddings/indexing.
    // (Most delay is Ollama cold-start; this avoids extra vector work.)
    const trimmed = (userQuery || '').toString().trim();
    const isVeryShort = trimmed.length <= 80;
    const looksLikeCodebaseQuestion = /(repo|repository|project|file|folder|directory|function|class|error|stack|trace|import|export|typescript|javascript|node|express|vscode|extension|server|endpoint|route)/i.test(trimmed);
    const asksForGenericSnippet = /(write|create|generate|example|sample)\b/i.test(trimmed);
    const containsMention = /@([^\s]+)/.test(trimmed);
    const shouldFastPass = !isFileMode && !containsMention && isVeryShort && !looksLikeCodebaseQuestion && asksForGenericSnippet;
    if (shouldFastPass) {
        console.log(`[FAST-PASS] 🚀 Generic short prompt. Skipping retrieval/indexing.`);
        const mentionsPython = /\bpython\b|\bpy\b/i.test(trimmed);
        const mentionsHtml = /\bhtml\b/i.test(trimmed);
        const mentionsJs = /\bjavascript\b|\bnode\b|\bjs\b/i.test(trimmed);

        const defaultFile =
            mentionsPython ? 'main.py' :
            mentionsHtml ? 'index.html' :
            mentionsJs ? 'index.js' :
            'main.txt';

        const basePrompt = mode === 'agent'
            ? `You MUST respond using the multi-file protocol.\nCreate the solution in a file named "${defaultFile}".\n\nTASK:\n${trimmed}`
            : trimmed;
        const finalPrompt = mode === 'agent' ? `${agentInstruction}\n\n${basePrompt}` : basePrompt;
        return { fullPrompt: finalPrompt, modelName };
    }

    let contextCode = '';
    if (!isFileMode) {
        console.log(`[STEP 1] 📚 REPO MODE DETECTED: Searching Vector Knowledge Base...`);
        
        // Non-blocking background indexing
        ensureIndexed();
        
        const relevantDocs = await retrievalService.retrieveContext(userQuery, 10);
        console.log(`[STEP 2] 🚀 RETRIEVAL COMPLETE: Identified ${relevantDocs.length} relevant code chunks.`);
        
        contextCode = relevantDocs.map(doc =>
            `--- [FILE: ${doc.metadata.filePath}] ---\n${doc.content}`
        ).join("\n\n");
    }

    const basePrompt = isFileMode
        ? `Update the following code according to the instructions.\n\nFILE:\n${extraContext}\n\nINSTRUCTION:\n${userQuery}`
        : `You are an expert developer. Answer using the context.\n\nREPOSITORY CONTEXT:\n${contextCode}\n\nTASK / GOAL:\n${userQuery}`;

    const finalPrompt = mode === 'agent' ? `${agentInstruction}\n\n${basePrompt}` : basePrompt;

    return {
        fullPrompt: finalPrompt,
        modelName
    };
}


// ============================================================
// ENDPOINTS
// ============================================================

app.get('/ai/indexing-status', (req, res) => {
    res.json(vectorStoreService.getIndexingStatus());
});

// Warm up Ollama model to avoid first-request cold-start delays.
app.post('/ai/warmup', async (req, res) => {
    try {
        const { model } = req.body || {};
        const modelName = model || await modelService.getDefaultModel();
        await langchainService.askLLM('Reply with "ready".', modelName);
        res.json({ success: true, model: modelName });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

app.post('/run-agent', async (req, res) => {
    try {
        const result = await aiAgentController.runAgent(req.body);
        res.json(result);
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

app.post('/ai/ask-stream', async (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');

    // 🚀 IMPROVED HEARTBEAT: Keep socket active during slow model swapping on 8GB RAM
    res.write(`data: ${JSON.stringify({ chunk: "📡 Connection established. Preparing AI model...\n" })}\n\n`);
    
    // Low-frequency pulse to prevent client-side timeout during massive cold-start/swaps
    const heartbeat = setInterval(() => {
        res.write(`data: ${JSON.stringify({ chunk: " " })}\n\n`); 
    }, 30000);

    try {
        const { prompt, mode, model, context } = req.body;
        
        // Let the user know we are working on the context
        res.write(`data: ${JSON.stringify({ chunk: "📡 Analyzing repository context and generating embeddings...\n" })}\n\n`);
        
        const { fullPrompt, modelName } = await prepareRagPrompt(prompt, mode || 'ask', context || '', model);

        clearInterval(heartbeat); // Stop pulses once LLM logic officially takes over streaming

        for await (const chunk of langchainService.streamLLM(fullPrompt, modelName)) {
            res.write(`data: ${JSON.stringify({ chunk })}\n\n`);
        }
        res.write('data: [DONE]\n\n');
        res.end();
    } catch (error) {
        clearInterval(heartbeat);
        res.write(`data: ${JSON.stringify({ error: error.message })}\n\n`);
        res.end();
    }
});

app.post('/ai/ask', async (req, res) => {
    try {
        const { prompt, mode, model, context } = req.body;
        const { fullPrompt, modelName } = await prepareRagPrompt(prompt, mode || 'ask', context || '', model);
        const answer = await langchainService.askLLM(fullPrompt, modelName);
        res.json({ success: true, data: answer });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

app.post('/ai/edit-file', async (req, res) => {
    try {
        const { instruction, filePath, fileContent } = req.body;
        const result = await editService.generateEdit(instruction, filePath, fileContent);
        res.json({ success: true, patch: result.patch, path: result.path });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

app.get('/ai/models', async (req, res) => {
    try {
        const models = await modelService.getAvailableModels();
        const defaultModel = await modelService.getDefaultModel();
        res.json({ success: true, data: models, default: defaultModel });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// Master Server Instance (Locked in memory)
let serverInstance;

serverInstance = app.listen(4000, () => {
    console.log(`=========================================`);
    console.log(`  AI Mirror Server Active on Port 4000   `);
    console.log(`=========================================`);

    // Heartbeat to keep experimental Node.js versions alive (Silenced for cleaner console)
    setInterval(() => {
        // No log, just keeping event loop alive
    }, 60000);
});
