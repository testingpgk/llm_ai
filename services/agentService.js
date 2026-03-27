const aiService = require('./aiService');
const fileService = require('./fileService');
const fileSystemService = require('./fileSystemService');

async function runAgent(instruction) {
    const log = [];
    try {
        log.push("Step 1: Understanding user request...");
        
        // List all available files for context
        const allFiles = await fileSystemService.listAllFiles();
        
        log.push("Step 2: Deciding which files to read...");
        const decisionPrompt = `
You are an autonomous agent.
User Request: ${instruction}

Available Files:
${allFiles.join('\n')}

Based on the request, which files do you need to read to accomplish this?
Return ONLY a valid JSON array of file paths. Example: ["src/index.js", "package.json"]
Do not add any explanations or markdown formatting outside the JSON array.
`;
        
        const decisionResponse = await aiService.generateCodeUpdate('', decisionPrompt, 60000);
        let filesToRead = [];
        try {
            // Strip potential markdown bloat
            const jsonMatch = decisionResponse.match(/\[.*\]/s);
            filesToRead = JSON.parse(jsonMatch ? jsonMatch[0] : decisionResponse);
        } catch (e) {
            log.push(`Failed to parse file decision. Falling back to empty array. Response was: ${decisionResponse}`);
        }

        log.push(`Decided to read: ${filesToRead.join(', ')}`);

        // Read the chosen files
        let filesContext = "";
        for (const filePath of filesToRead) {
            try {
                const content = await fileService.readFile(filePath);
                filesContext += `--- File: ${filePath} ---\n${content}\n\n`;
            } catch (err) {
                log.push(`Could not read ${filePath}: ${err.message}`);
            }
        }

        log.push("Step 3: Calling AI to determine changes...");
        const executionPrompt = `
You are an expert software engineer.
User Request: ${instruction}

Context Files:
${filesContext}

Determine the necessary code changes. 
For each file you want to edit or create, output EXACTLY in this format:
File: path/to/file.ext
\`\`\`
[Complete File Content]
\`\`\`

Only output files that need changes. Return full file content.
`;
        
        const executionResponse = await aiService.generateCodeUpdate('', executionPrompt, 120000);
        
        log.push("Step 4: Modifying files...");
        const edits = parseEdits(executionResponse);
        
        if (edits.length === 0) {
            log.push("AI decided no changes were necessary or output format was incorrect.");
        }

        for (const edit of edits) {
            log.push(`Writing to ${edit.path}...`);
            await fileService.writeFile(edit.path, edit.content);
        }

        log.push("Task complete.");
        return { success: true, logs: log, editsApplied: edits.map(e => e.path) };

    } catch (error) {
        log.push(`Agent crashed: ${error.message}`);
        return { success: false, logs: log, error: error.message };
    }
}

function parseEdits(aiText) {
    const edits = [];
    // Matches "File: filename.ext" followed by a code block
    const regex = /File:\s*([^\n]+)\s*\n```[a-z]*\n([\s\S]*?)```/g;
    let match;
    while ((match = regex.exec(aiText)) !== null) {
        edits.push({
            path: match[1].trim(),
            content: match[2]
        });
    }
    return edits;
}

module.exports = { runAgent };
