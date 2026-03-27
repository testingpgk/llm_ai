const { generateResponse, listLocalModels } = require("../services/ollamaService");
const { scrapeUrlContent } = require("../services/webScraperService");
const { listAllFiles, getFileContent, saveFileContent, setProjectRoot, getProjectRoot, getWholeProjectContext } = require("../services/fileSystemService");

// General chat (Codebase Aware)
exports.askAI = async (req, res) => {
    try {
        const { prompt, mode, model, context } = req.body;
        console.log(`Ask AI (${mode || 'ask'}) on model ${model}:`, prompt?.substring(0, 100));

        // Fetch file list
        const files = await listAllFiles();
        
        let projectContext = "";
        try {
            const vectorService = require("../services/vectorService");
            const relevantChunks = await vectorService.searchSimilar(prompt, 5);
            if (relevantChunks && relevantChunks.length > 0) {
                console.log(`Found ${relevantChunks.length} relevant chunks from Vector DB`);
                projectContext = "RELEVANT CODE CHUNKS FROM VECTOR DB:\n" + 
                    relevantChunks.map(c => `--- File: ${c.metadata.source} (Chunk ${c.metadata.chunkIndex}) ---\n${c.content}`).join('\n\n');
            } else {
                if (prompt.toLowerCase().includes("read") || prompt.toLowerCase().includes("analyze")) {
                    projectContext = await getWholeProjectContext();
                }
            }
        } catch (e) {
            console.error("Vector search skipped/failed:", e.message);
            if (prompt.toLowerCase().includes("read") || prompt.toLowerCase().includes("analyze")) {
                projectContext = await getWholeProjectContext();
            }
        }

        const systemPrompt = `
You are a professional AI Developer assistant (like Cursor/Antigravity).
Current Project Root: ${getProjectRoot()}
Project Files: ${files.join(", ")}

${projectContext ? "FULL PROJECT CONTEXT:\n" + projectContext : ""}
${context ? "USER-PROVIDED CONTEXT:\n" + context : ""}

MODE: ${mode || "ask"}
- If "agent": You are in FULL ORCHESTRATION mode. 
    1. Be highly proactive. Analyze the whole project and determine all necessary changes.
    2. Suggest creating, editing, and deleting files as needed.
    3. Use "File: path/to/file.ext" for creations/edits.
    4. Use "DELETE File: path/to/file.ext" for deletions.
    5. Provide complete, bug-free, and production-ready code.

- If "ask": Answer questions. Provide guidance without direct file operations.

RULES:
1. MANDATORY: For every file you want to create or edit, follow this EXACT format:
   File: relative/path/to/file.ext
   \`\`\`language
   [Complete File Content]
   \`\`\`
2. For deletions, use: "DELETE File: relative/path/to/file.ext"
3. In Agent mode, skip conversational filler. Go straight to providing the file operations.
4. Always provide the FULL content of the file.
5. If you need more info, ask the user to mention specific files with @.

User Request: ${prompt}
`;

        const response = await generateResponse(systemPrompt, model || "llama3:8b");
        res.json({ success: true, data: response });
    } catch (error) {
        console.error("Error in askAI:", error.message);
        res.status(500).json({ success: false, error: error.message });
    }
};


// ... (other methods)

// Get available models with capability info
const AGENT_CAPABLE = ['llama3', 'codellama', 'codegemma', 'starcoder', 'qwen2.5-coder', 'qwen-coder', 'wizardcoder', 'phind-codellama', 'magicoder', 'stable-code', 'granite-code'];

exports.getModels = async (req, res) => {
    try {
        const modelNames = await listLocalModels();
        const models = modelNames.map(name => ({
            name,
            agentCapable: AGENT_CAPABLE.some(f => name.toLowerCase().includes(f))
        }));
        res.json({ success: true, data: models });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
};

// Update Project Root
exports.updateProjectRoot = async (req, res) => {
    try {
        const { path: newPath } = req.body;
        setProjectRoot(newPath);
        res.json({ success: true, message: `Root changed to ${newPath}`, current: getProjectRoot() });
    } catch (error) {
        res.status(400).json({ success: false, error: error.message });
    }
};

// Analyze URL
exports.analyzeUrl = async (req, res) => {
    try {
        const { url, instruction } = req.body;
        if (!url) {
            return res.status(400).json({ success: false, error: "URL is required" });
        }

        console.log(`Analyzing URL: ${url}`);
        const content = await scrapeUrlContent(url);
        console.log("URL content scraped successfully");

        const prompt = `
Analyze the following content from the website ${url}.
Based on this content, answer the following request:
${instruction || "Summarize the key information."}

Web Content:
${content}
`;

        const response = await generateResponse(prompt);
        console.log("Ollama analysis complete");

        res.json({ success: true, data: response });
    } catch (error) {
        console.error("Error in analyzeUrl:", error.message);
        res.status(500).json({ success: false, error: error.message });
    }
};

// List Project Files
exports.listProjectFiles = async (req, res) => {
    try {
        const files = await listAllFiles();
        res.json({ success: true, data: files });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
};

// Read Project File
exports.readProjectFile = async (req, res) => {
    try {
        const { path } = req.query;
        if (!path) return res.status(400).json({ success: false, error: "Path is required" });
        const content = await getFileContent(path);
        res.json({ success: true, data: content });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
};

// Write Project File
exports.writeProjectFile = async (req, res) => {
    try {
        const { path, content } = req.body;
        if (!path) return res.status(400).json({ success: false, error: "Path is required" });
        await saveFileContent(path, content);
        res.json({ success: true, message: "File saved successfully" });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
};

// Auto Edit File
exports.autoEditFile = async (req, res) => {
    try {
        const { path: filePath, instruction } = req.body;
        if (!filePath || !instruction) {
            return res.status(400).json({ success: false, error: "Path and instruction are required" });
        }

        console.log(`Auto-editing file: ${filePath}`);
        const originalContent = await getFileContent(filePath);

        const prompt = `
You are a coding assistant.
Modify the following file based on this instruction: ${instruction}

File path: ${filePath}
Content:
${originalContent}

Return ONLY the updated content of the file. No explanations, no markdown code blocks.
`;

        const updatedContent = await generateResponse(prompt);
        await saveFileContent(filePath, updatedContent);
        console.log(`File ${filePath} updated and saved.`);

        res.json({ success: true, data: updatedContent });
    } catch (error) {
        console.error("Error in autoEditFile:", error.message);
        res.status(500).json({ success: false, error: error.message });
    }
};

// Code conversion
// ...
// ... (rest of the code)
exports.codeConvert = async (req, res) => {
    try {
        const { code, target } = req.body;
        console.log("Code Convert target:", target);

        const prompt = `
Convert the following code into ${target}.
Keep same logic and structure.

Code:
${code}
`;

        const response = await generateResponse(prompt);
        console.log("Code Convert success");

        res.json({ success: true, data: response });
    } catch (error) {
        console.error("Error in codeConvert:", error.message);
        res.status(500).json({ success: false, error: error.message });
    }
};

// Edit code
exports.editCode = async (req, res) => {
    try {
        const { code, instruction } = req.body;
        console.log("Edit Code instruction:", instruction);

        const prompt = `
You are a coding assistant.
Modify the code based on instruction.

Instruction: ${instruction}

Code:
${code}

Return only updated code.
`;

        const response = await generateResponse(prompt);
        console.log("Edit Code success");

        res.json({ success: true, data: response });
    } catch (error) {
        console.error("Error in editCode:", error.message);
        res.status(500).json({ success: false, error: error.message });
    }
};