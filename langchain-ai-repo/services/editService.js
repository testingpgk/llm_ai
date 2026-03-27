const retrievalService = require('./retrievalService');
const langchainService = require('./langchainService');

class EditService {
    /**
     * Executes the Code Modification pipeline utilizing cross-file semantic context tracking
     * @param {string} instruction 
     * @param {string} filePath Absolute path to the strictly targeted file
     * @param {string} fileContent Raw payload of the file currently being edited
     */
    async generateEdit(instruction, filePath, fileContent) {
        // 1. Retrieve broad structural RAG context chunks associated with the editing syntax/instruction
        const relevantDocs = await retrievalService.retrieveContext(instruction, 5);
        
        // Exclude chunks mapped natively to the Target File to prevent context pollution/redundancy
        const contextDocs = relevantDocs.filter(d => !d.metadata.filePath.includes(filePath) || !filePath.includes(d.metadata.filePath));
        const contextBlock = contextDocs.map(doc => `--- [FILE: ${doc.metadata.filePath}] ---\n${doc.content}`).join("\n\n");

        // 2. Strict Prompt Instruction Payload mapping to exact prompt specifications
        const promptText = `Modify the code while keeping consistency with existing project structure.
Return updated code only.

Context:
${contextBlock}

Target File Code To Modify:
--- [FILE: ${filePath}] ---
${fileContent}

Instruction:
${instruction}`;

        console.log(`Instructing LLM to modify block from: ${filePath} while analyzing ${contextDocs.length} external structural RAG chunks.`);
        
        // 3. Send Instruction to LLM
        const rawLLMResponse = await langchainService.askLLM(promptText);

        // Strip any markdown codeblock backticks if the model ignores the "Return code only" rule
        const sanitizedCode = rawLLMResponse
            .replace(/^```[a-z]*\n/gi, '')
            .replace(/```$/g, '')
            .trim();

        // 4. Return formatted response mapping to schema
        return {
            updatedCode: sanitizedCode,
            path: filePath
        };
    }
}

module.exports = new EditService();
