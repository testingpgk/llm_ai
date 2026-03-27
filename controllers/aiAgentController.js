const fileService = require('../services/fileService');
const aiService = require('../services/aiService');

const editFile = async (req, res) => {
    const start = Date.now();
    try {
        const { filePath, filePaths, fileContent, instruction, dryRun, timeoutMs } = req.body;

        if (!instruction) {
            return res.status(400).json({ success: false, message: "Instruction is required" });
        }

        // Fast path for when editor sends content directly
        if (fileContent) {
            const newContent = await aiService.generateCodeUpdate(fileContent, instruction, timeoutMs || 60000);
            const timeTakenMs = Date.now() - start;
            return res.json({ success: true, updatedCode: newContent, timeTakenMs });
        }

        const targets = filePaths || (filePath ? [filePath] : []);
        if (targets.length === 0) {
            return res.status(400).json({ success: false, message: "filePath or filePaths array required" });
        }

        console.log(`[AI Agent] Editing ${targets.length} files. Instruction: ${instruction}`);

        const results = [];

        for (const target of targets) {
            try {
                // Read
                const content = await fileService.readFile(target);

                // AI Edit
                console.log(`[AI Agent] Generating update for ${target}...`);
                const newContent = await aiService.generateCodeUpdate(content, instruction, timeoutMs || 60000);

                // Backup & Diff
                const absolutePath = fileService.validatePath(target);
                let backupPath = null;

                if (!dryRun) {
                    backupPath = await fileService.backupFile(absolutePath);
                    await fileService.writeFile(target, newContent);
                    console.log(`[AI Agent] File updated: ${target} (Backup: ${backupPath || 'None'})`);
                }

                // Simple preview
                const diffPreview = createSimpleDiff(content, newContent);

                results.push({
                    file: target,
                    success: true,
                    backup: dryRun ? 'Skipped in Dry Run' : backupPath,
                    diff: diffPreview
                });
            } catch (err) {
                console.error(`[AI Agent] Error on ${target}:`, err.message);
                results.push({
                    file: target,
                    success: false,
                    error: err.message
                });
            }
        }

        const timeTakenMs = Date.now() - start;
        console.log(`[AI Agent] Completed in ${timeTakenMs}ms.`);

        return res.json({
            success: true,
            message: "File processing complete",
            dryRun: !!dryRun,
            timeTakenMs,
            results
        });

    } catch (error) {
        console.error("[AI Agent] Fatal Error:", error);
        return res.status(500).json({ success: false, message: "Internal Server Error", error: error.message });
    }
};

const indexRepo = async (req, res) => {
    try {
        const { repoData } = req.body;
        if (!repoData || !Array.isArray(repoData)) {
            return res.status(400).json({ success: false, message: "Valid repoData array is required" });
        }

        const vectorService = require('../services/vectorService');
        console.log(`[AI Agent] Indexing ${repoData.length} files...`);
        const totalChunks = await vectorService.indexFiles(repoData);

        return res.json({ success: true, message: "Indexing complete", totalChunks });
    } catch (error) {
        console.error("[AI Agent] Error indexing repo:", error);
        return res.status(500).json({ success: false, message: "Internal Server Error", error: error.message });
    }
};

// Generates a structural overview diff
function createSimpleDiff(oldText, newText) {
    const oldLines = oldText.split('\n');
    const newLines = newText.split('\n');

    // Quick diff summary
    return {
        originalLength: oldText.length,
        newLength: newText.length,
        originalLineCount: oldLines.length,
        newLineCount: newLines.length,
        status: oldText === newText ? "Unchanged" : "Changed"
    };
}

const runAgentJob = async (req, res) => {
    try {
        const { instruction } = req.body;
        if (!instruction) return res.status(400).json({ success: false, message: "Instruction is required" });

        const agentService = require('../services/agentService');
        const result = await agentService.runAgent(instruction);

        return res.json(result);
    } catch (error) {
        return res.status(500).json({ success: false, error: error.message });
    }
};

module.exports = { editFile, indexRepo, runAgentJob };
