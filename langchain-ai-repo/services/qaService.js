const retrievalService = require('./retrievalService');
const langchainService = require('./langchainService');

class QAService {
    /**
     * Complete Retrieval-Based QA Pipeline
     * @param {string} query The user's question
     */
    async answerQuery(query) {
        // 1. Fetch top 12 relevant chunks from vector DB natively scanning across multiple files
        const relevantDocs = await retrievalService.retrieveContext(query, 12);

        // 2. Map and group scattered semantic chunks explicitly by their parent File Paths
        const groupedFiles = {};
        for (const doc of relevantDocs) {
            const fp = doc.metadata.filePath;
            if (!groupedFiles[fp]) groupedFiles[fp] = [];
            
            // Push individual syntax chunk
            groupedFiles[fp].push(doc.content);
        }

        // 3. Systematically bundle the string array isolating each File conceptually
        let contextParts = [];
        for (const [filePath, chunks] of Object.entries(groupedFiles)) {
            // Join structural chunks from the exact same file together cleanly inside one header loop
            const fileBlock = `--- [FILE: ${filePath}] ---\n${chunks.join('\n\n...\n\n')}`;
            contextParts.push(fileBlock);
        }

        let contextCode = contextParts.join("\n\n==============\n\n");
        
        // Mathematical cap restricting massive LLM token bloat explicitly
        if (contextCode.length > 12000) {
            contextCode = contextCode.substring(0, 12000) + "\n...[TRUNCATED TO FIT CONTEXT WINDOW]...";
        }

        // 3. Send structured prompt strictly matching RAG specifications
        const promptText = `You are a senior developer.

Use the following code context to answer the question.

Context:
${contextCode}

Question:
${query}

Rules:
- Be precise
- Reference file names if possible
- Do not hallucinate`;

        // 4. Return answer
        return await langchainService.askLLM(promptText);
    }
}

module.exports = new QAService();
