const vectorStoreService = require('./vectorStoreService');

/**
 * High-performance semantic retrieval function.
 * 
 * @param {string} query - The natural language query
 * @param {string} projectName - The project folder to narrow search
 * @param {number} limit - Maximum number of chunks to return (default: 5)
 * @returns {Promise<Array>} - Top relevant code chunks
 */
async function retrieveCodeChunks(query, projectName, limit = 5) {
    console.log(`[Retrieval] 🔍 Searching: "${query}" (Project: ${projectName})`);

    // 1. Build Metadata Filter
    const filter = projectName ? { project: projectName } : undefined;

    // 2. Execute Similarity Search with Strict Limit
    // (We pull a few more for potential reranking/deduplication if needed, but return exactly 'limit')
    const rawResults = await vectorStoreService.similaritySearch(query, limit, filter);

    if (!rawResults || rawResults.length === 0) {
        console.warn(`[Retrieval] ⚠️ No relevant matches found in project "${projectName}".`);
        return [];
    }

    // 3. Formulate Clean Output (Content + Metadata)
    return rawResults.map(doc => ({
        content: doc.pageContent,
        filePath: doc.metadata.filePath,
        lines: `${doc.metadata.startLine}-${doc.metadata.endLine}`,
        score: doc.score // If score is available from the vector store
    }));
}

module.exports = { retrieveCodeChunks };
