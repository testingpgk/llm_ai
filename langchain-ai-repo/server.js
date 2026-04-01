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
You are in AGENT MODE. Your goal is to propose code changes.
Use the following strict formats for your response:

1. TO MODIFY AN EXISTING FILE:
<<<<<<< SEARCH
[exact code from the file]
=======
[your new code]
>>>>>>> REPLACE

2. TO CREATE A NEW FILE:
<<<<<<< CREATE: [relative_path]
[full file content]
>>>>>>> CREATE

- DO NOT use colons like "<<<<<<< SEARCH:". 
- ALWAYS include "=======" between search and replace.
- Keep the SEARCH block as short as possible to match the code.
- DO NOT put the file path inside the SEARCH block.
`;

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

    // 📡 HEARTBEAT: Keep socket alive during slow RAG/Model startup
    res.write(`data: ${JSON.stringify({ chunk: "📡 Connection established. Identifying relevant code chunks...\n" })}\n\n`);

    try {
        const { prompt, mode, model, context } = req.body;
        const { fullPrompt, modelName } = await prepareRagPrompt(prompt, mode || 'ask', context || '', model);

        for await (const chunk of langchainService.streamLLM(fullPrompt, modelName)) {
            res.write(`data: ${JSON.stringify({ chunk })}\n\n`);
        }
        res.write('data: [DONE]\n\n');
        res.end();
    } catch (error) {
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
