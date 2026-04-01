const express = require('express');
const cors = require('cors');
const path = require('path');
const http = require('http');
const https = require('https');

// Modular Services (Root)
const indexingService = require('./services/indexingService');
const retrievalService = require('./services/retrievalService');
const langchainService = require('./services/langchainService');
const modelService = require('./services/ModelService');
const editService = require('./services/editService');

const app = express();
app.use(cors());
app.use(express.json());

const REPO_ROOT = __dirname;
let isIndexed = false;
let indexingPromise = null;

async function ensureIndexed() {
    if (isIndexed) return;
    if (indexingPromise) return indexingPromise;

    indexingPromise = (async () => {
        try {
            console.log(`\n=========================================`);
            console.log(`[STARTUP] 🔍 Intelligent Scan: ${REPO_ROOT}`);
            const chunksIndexed = await indexingService.indexRepository(REPO_ROOT);
            isIndexed = true;
            console.log(`[STARTUP] ✅ Scan Complete! ${chunksIndexed} optimized chunks stored.`);
            console.log(`=========================================\n`);
        } catch (err) {
            console.error(`[STARTUP] ❌ Scan Failed: ${err.message}`);
            isIndexed = true;
        }
        indexingPromise = null;
    })();

    return indexingPromise;
}

// OPTIMIZED: Rapid-Pass Intent Detection & Background Indexing
async function prepareRagPrompt(userQuery, mode = 'ask', extraContext = '', modelInput = null) {
    const modelName = modelInput || await modelService.getDefaultModel();
    let isFileMode = extraContext && extraContext.trim().length > 0;
    
    // SPEED FIX: Instant pass for Greetings (No RAG Search)
    const isGreeting = /^(hi|hello|hey|greetings|morning|afternoon|evening)(\s|$)/i.test(userQuery.trim());
    if (isGreeting) {
        console.log(`[RAPID-PASS] 🚀 Greeting detected. Bypassing RAG for instant response.`);
        return { fullPrompt: userQuery, modelName };
    }

    if (isFileMode) {
        console.log(`[STEP 1] 📄 FILE MODE DETECTED: Analyzing Active Context...`);
        return { 
            fullPrompt: `Review the following code and answer the user query.\n\nCODE:\n${extraContext}\n\nQUERY: ${userQuery}`, 
            modelName 
        };
    } else {
        console.log(`[STEP 1] 📚 REPO MODE DETECTED: Searching Vector Knowledge Base...`);
        
        // OPTIMIZATION: Non-blocking background indexing
        ensureIndexed(); 
        
        const relevantDocs = await retrievalService.retrieveContext(userQuery, 10);
        console.log(`[STEP 2] 🚀 RETRIEVAL COMPLETE: Identified ${relevantDocs.length} relevant code chunks.`);
        
        const contextCode = relevantDocs.map(doc =>
            `--- [FILE: ${doc.metadata.filePath}] ---\n${doc.content}`
        ).join("\n\n");

        return { 
            fullPrompt: `You are an expert developer. Answer using the context.\n\nCONTEXT:\n${contextCode}\n\nQUERY: ${userQuery}`, 
            modelName 
        };
    }
}

app.get('/ai/models', async (req, res) => {
    try {
        const models = await modelService.getAvailableModels();
        const defaultModel = await modelService.getDefaultModel();
        res.json({ success: true, data: models, default: defaultModel });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

app.post('/ai/ask-stream', async (req, res) => {
    try {
        const { prompt, mode, model, context } = req.body;
        const { fullPrompt, modelName } = await prepareRagPrompt(prompt, mode || 'ask', context || '', model);
        
        res.setHeader('Content-Type', 'text/event-stream');
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Connection', 'keep-alive');

        console.log(`[STEP 3] 🧠 LLM INITIATED: Sending instructions to ${modelName}...`);
        
        for await (const chunk of langchainService.streamLLM(fullPrompt, modelName)) {
            res.write(`data: ${JSON.stringify({ chunk })}\n\n`);
        }
        res.write('data: [DONE]\n\n');
        res.end();
        console.log(`[SUCCESS] Generation complete.\n`);
    } catch (error) {
        console.error(`[ERROR] Generation failed: ${error.message}`);
        res.write(`data: ${JSON.stringify({ error: error.message })}\n\n`);
        res.end();
    }
});

app.post('/ai/apply-patch', async (req, res) => {
    const { original, patch } = req.body;
    const patched = editService.applySearchReplace(original, patch);
    res.json({ success: true, data: patched });
});

app.listen(3000, () => {
    console.log(`=========================================`);
    console.log(`  AI Mirror Master Server: Port 3000     `);
    console.log(`=========================================`);
});