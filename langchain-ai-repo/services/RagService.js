const indexingService = require('./indexingService');
const retrievalService = require('./retrievalService');
const vectorStoreService = require('./vectorStoreService');

/**
 * RagService: Unified AI Memory Module
 * Handles repository indexing and semantic context retrieval.
 */
class RagService {
    /**
     * Indexes a repository or sub-directory
     */
    async indexRepo(path, projectName = 'root') {
        console.log(`[RagService] 🧠 Indexing project: ${projectName} at ${path}`);
        return await indexingService.indexDirectory(path, projectName);
    }

    /**
     * Retrieves relevant context for a query, filtered by project
     */
    async getContext(query, projectName = null, limit = 10) {
        console.log(`[RagService] 🔍 Searching context for: "${query}" (Project: ${projectName || 'All'})`);
        return await retrievalService.retrieveContext(query, limit, projectName);
    }

    /**
     * Clears indexed data for a specific project
     */
    async clearProject(projectName) {
        // Implementation for purging specific project metadata from vector store
        console.log(`[RagService] 🧹 Purging project data: ${projectName}`);
        // Add vector store purge logic if supported by Chroma
    }
}

module.exports = new RagService();
