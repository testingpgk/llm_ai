const retrievalService = require('./retrievalService');
const langchainService = require('./langchainService');

class EditService {
    /**
     * Executes the Code Modification pipeline utilizing SEARCH/REPLACE blocks.
     * This mirrors Cursor's precision editing for high-reliability surgical updates.
     * @param {string} instruction 
     * @param {string} filePath 
     * @param {string} fileContent 
     */
    async generateEdit(instruction, filePath, fileContent) {
        const relevantDocs = await retrievalService.retrieveContext(instruction, 5);
        const contextDocs = relevantDocs.filter(d => !d.metadata.filePath.includes(filePath));
        const contextBlock = contextDocs.map(doc => `--- [FILE: ${doc.metadata.filePath}] ---\n${doc.content}`).join("\n\n");

        const promptText = `Your task is to surgically modify the code.
        
REPOSITORY CONTEXT:
${contextBlock}

TARGET FILE:
${filePath}

ORIGNAL CODE:
${fileContent}

INSTRUCTION:
${instruction}

OUTPUT RULES:
- Use SEARCH/REPLACE blocks.
- Exactly match the indentation and whitespace of the original code.
- Format:
<<<<<<< SEARCH
[code to find]
=======
[code to replace with]
>>>>>>> REPLACE`;

        console.log(`[EDIT] Requesting surgical patch for: ${filePath}`);
        const response = await langchainService.askLLM(promptText);

        return {
            patch: response,
            path: filePath,
            strategy: 'search-replace'
        };
    }
}

module.exports = new EditService();
