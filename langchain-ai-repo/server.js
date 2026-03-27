const express = require('express');
const cors = require('cors');
const path = require('path');
const http = require('http');
const retrievalService = require('./services/retrievalService');
const langchainService = require('./services/langchainService');
const indexingService = require('./services/indexingService');
const editService = require('./services/editService');

const app = express();
app.use(cors());
app.use(express.json());

// Debug mode — set to true to print retrieved chunks before sending to LLM
const DEBUG_MODE = true;

// The workspace root that should be indexed
const REPO_ROOT = path.join(__dirname, '..');

// Track indexing state
let isIndexed = false;
let indexingPromise = null;

// ============================================================
// AUTO-INDEXING — Ensures DB is populated before any query
// ============================================================
async function ensureIndexed() {
    if (isIndexed) return;
    if (indexingPromise) return indexingPromise; // Avoid duplicate indexing

    indexingPromise = (async () => {
        console.log(`\n[STARTUP] ========================================`);
        console.log(`[STARTUP] Auto-indexing repository: ${REPO_ROOT}`);
        console.log(`[STARTUP] ========================================\n`);

        try {
            const chunksIndexed = await indexingService.indexRepository(REPO_ROOT);
            isIndexed = true;
            console.log(`[STARTUP] ✅ Auto-index complete! ${chunksIndexed} chunks stored in Vector DB.\n`);
        } catch (err) {
            console.error(`[STARTUP] ❌ Auto-index failed: ${err.message}`);
            // Still mark as indexed so we don't keep retrying on every request
            isIndexed = true;
        }
        indexingPromise = null;
    })();

    return indexingPromise;
}

// ============================================================
// CORE RAG FUNCTION — Used by ALL endpoints
// ============================================================
async function ragRetrieveAndPrompt(userQuery, mode = 'ask', extraContext = '', modelName = 'llama3:8b') {
    let isFileMode = extraContext && extraContext.trim().length > 0;
    let contextCode = '';
    let fullPrompt = '';

    const editKeywords = ['update', 'complete', 'fix', 'modify', 'edit', 'rewrite', 'change'];
    const isEditIntent = editKeywords.some(kw => userQuery.toLowerCase().includes(kw));

    if (isFileMode) {
        // ==========================================
        // FILE MODE (@file or active editor is open)
        // ==========================================
        console.log(`\n[MODE] 📄 FILE MODE INITIATED (Intent: ${isEditIntent ? 'EDIT' : 'ANALYZE'})`);
        
        contextCode = extraContext;
        
        if (contextCode.length > 18000) {
            console.warn(`[FILE] ⚠️ Active file exceeded 18k chars, trimming...`);
            contextCode = contextCode.substring(0, 18000) + "\n...[TRUNCATED TO LIMIT]";
        }

        if (isEditIntent) {
            // EDIT MODE
            fullPrompt = `You are a senior developer.

Your job is to MODIFY or COMPLETE the code based on the instruction.

Rules:
- You ARE allowed to add missing structure
- You SHOULD fix incomplete code
- You SHOULD make it a valid working file
- Preserve existing content
- Return ONLY full updated code
- Do NOT include explanation

Code:
${contextCode}

Instruction:
${userQuery}`;
        } else {
            // ANALYZE MODE
            fullPrompt = `You are a strict code analyzer.

Rules:
- DO NOT modify code
- DO NOT add anything
- Only explain what exists

Code:
${contextCode}

Question:
${userQuery}`;
        }

    } else {
        // ==========================================
        // REPO MODE (RAG retrieval)
        // ==========================================
        console.log(`\n[MODE] 📚 REPO MODE INITIATED (No explicit file targeted)`);
        
        // Lazy-load index ONLY upon user action, prevents full repo load on start
        await ensureIndexed();
        
        console.log(`[RAG] Step 1: Retrieving strictly limited chunks for: "${userQuery}"`);
        const relevantDocs = await retrievalService.retrieveContext(userQuery, 3);

        if (!relevantDocs || relevantDocs.length === 0) {
            console.warn(`[RAG] ⚠️ WARNING: No chunks retrieved! Returning strict failure.`);
            return "No relevant code found in the repository for this query. Try opening a file.";
        }

        const fileNames = [...new Set(relevantDocs.map(d => d.metadata.filePath))];
        console.log(`[RAG] Step 2: Retrieved ${relevantDocs.length} chunks from ${fileNames.length} files:`);
        fileNames.forEach(f => console.log(`   📄 ${f}`));

        contextCode = relevantDocs.map(doc =>
            `--- [FILE: ${doc.metadata.filePath} | Lines ${doc.metadata.startLine}-${doc.metadata.endLine}] ---\n${doc.content}`
        ).join("\n\n");

        if (contextCode.length > 12000) {
            console.warn(`[RAG] ⚠️ Context exceeded 12k chars, trimming tightly...`);
            contextCode = contextCode.substring(0, 12000) + "\n...[TRUNCATED TO STRICT 12K LIMIT]";
        }

        fullPrompt = `Use the following repo context:

${contextCode}

Question:
${userQuery}

Rules:
- Do NOT ask the user for code — you already have it above
- Use ONLY the provided repository context to answer
- Be specific and reference exact file names
- Do not hallucinate or invent code that isn't in the context`;
    }

    // DEBUG LOGGING
    if (DEBUG_MODE) {
        console.log(`\n[DEBUG] ════════════════════════════════════════`);
        console.log(`[DEBUG] CONTEXT BEING SENT TO LLM (${contextCode.length} chars):`);
        console.log(`[DEBUG] ════════════════════════════════════════`);
        console.log(contextCode.substring(0, 1500) + (contextCode.length > 1500 ? '\n...[truncated in debug log]' : ''));
        console.log(`[DEBUG] ════════════════════════════════════════\n`);
    }

    // 7. Call LLM
    console.log(`[RAG] Step 3: Sending ${fullPrompt.length} char prompt to LLM...`);
    let answer = await langchainService.askLLM(fullPrompt, modelName);
    
    // Fallback mechanism to brutally enforce raw-code output in Agent mode
    if (isFileMode && mode === 'agent') {
        const hasMarkdownOrExplanation = answer.includes('```') || answer.toLowerCase().includes('here is');
        if (hasMarkdownOrExplanation) {
            console.warn(`[AGENT] AI violated strict rules (included markdown/text). Forcing strict retry...`);
            const retryPrompt = fullPrompt + `\n\nCRITICAL SYSTEM FAILURE: Your last response contained markdown or conversational text. YOU MUST RETURN RAW CODE ONLY. NO EXPLANATIONS. NO MARKDOWN FENCES.`;
            answer = await langchainService.askLLM(retryPrompt, modelName);
        }
    }

    console.log(`[RAG] Step 4: ✅ LLM response received (${answer.length} chars).`);

    return answer;
}

// ============================================================
// ENDPOINTS
// ============================================================

// POST /ai/repo-ask — Direct RAG QA
app.post('/ai/repo-ask', async (req, res) => {
    try {
        const { query } = req.body;
        if (!query) return res.status(400).json({ success: false, error: "Missing 'query'." });

        const answer = await ragRetrieveAndPrompt(query, 'ask', '', req.body.model);
        res.json({ success: true, query, answer });
    } catch (error) {
        console.error("[API] /ai/repo-ask Error:", error);
        res.status(500).json({ success: false, error: error.message });
    }
});

// POST /ai/ask — Extension compatibility (same RAG pipeline)
app.post('/ai/ask', async (req, res) => {
    try {
        const { prompt, mode, model, context } = req.body;
        if (!prompt) return res.status(400).json({ success: false, error: "Missing 'prompt'." });

        console.log(`\n[API] Extension Request (${mode || 'ask'}) on model ${model || 'default'}: ${prompt}`);
        const answer = await ragRetrieveAndPrompt(prompt, mode || 'ask', context || '', model);
        res.json({ success: true, data: answer });
    } catch (error) {
        console.error("[API] /ai/ask Error:", error);
        res.status(500).json({ success: false, error: error.message });
    }
});

// POST /ai/edit-file — RAG-enhanced code editing
app.post('/ai/edit-file', async (req, res) => {
    try {
        const { instruction, filePath, fileContent } = req.body;
        if (!instruction || !filePath || !fileContent) {
            return res.status(400).json({ success: false, error: "Missing 'instruction', 'filePath', or 'fileContent'." });
        }

        await ensureIndexed();
        console.log(`[API] Edit Request for: "${filePath}"`);
        const result = await editService.generateEdit(instruction, filePath, fileContent);
        res.json({ success: true, path: result.path, updatedCode: result.updatedCode });
    } catch (error) {
        console.error("[API] /ai/edit-file Error:", error);
        res.status(500).json({ success: false, error: error.message });
    }
});

// POST /ai/repo-index — Manual re-index trigger
app.post('/ai/repo-index', async (req, res) => {
    try {
        const folderPath = req.body.folderPath || REPO_ROOT;
        console.log(`[API] Manual Indexing Request for: "${folderPath}"`);

        isIndexed = false; // Force re-index
        const chunksIndexed = await indexingService.indexRepository(folderPath);
        isIndexed = true;

        res.json({ success: true, message: "Repository re-indexed", chunksIndexed });
    } catch (error) {
        console.error("[API] /ai/repo-index Error:", error);
        res.status(500).json({ success: false, error: error.message });
    }
});

// GET /ai/models — Ollama model list for extension dropdown
app.get('/ai/models', async (req, res) => {
    try {
        const data = await new Promise((resolve, reject) => {
            http.get('http://localhost:11434/api/tags', (resp) => {
                let body = '';
                resp.on('data', chunk => body += chunk);
                resp.on('end', () => resolve(body));
            }).on('error', reject);
        });
        const parsed = JSON.parse(data);
        const names = parsed.models 
            ? parsed.models.map(m => m.name).filter(name => !name.includes('embed')) 
            : ['llama3:8b'];
        res.json({ success: true, data: names });
    } catch (e) {
        res.json({ success: true, data: ['llama3:8b'] });
    }
});

// ============================================================
// SERVER STARTUP — Auto-index on boot
// ============================================================
const PORT = 4000;
app.listen(PORT, async () => {
    console.log(`=========================================`);
    console.log(`  LangChain AI Server Active on Port ${PORT} `);
    console.log(`  RAG Endpoints: /ai/ask, /ai/repo-ask   `);
    console.log(`  Debug Mode: ${DEBUG_MODE ? 'ON' : 'OFF'}                     `);
    console.log(`=========================================`);

    // Auto-indexing is now deferred exclusively to Repo Mode user prompts.
    console.log(`\n[STARTUP] Server ready. Intelligent Lazy-loading enabled (No boot block).`);
});
