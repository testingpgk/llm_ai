const vectorStoreService = require('./vectorStoreService');

class RetrievalService {
    /**
     * Executes highly optimized RAG retrieval utilizing semantic vector matching
     * overlaid with a Javascript hybrid keyword-reranking and deduplication layer.
     * 
     * @param {string} query The user's natural language query or instruction
     * @param {number} topK Amount of chunks to return (Default: 5)
     * @param {string} project Optional project name to filter by
     */
    async retrieveContext(query, topK = 5, project = null) {
        const msStartTimer = Date.now();
        console.log(`[RetrievalService] Executing hybrid semantic search for: "${query}" (Project: ${project || 'All'})...`);
        
        // 1. Fetch optimized subset (Top 25) for keyword reranking with project filter
        const filter = project ? { project } : undefined;
        const rawDocs = await vectorStoreService.similaritySearch(query, 25, filter);
        
        if (!rawDocs || rawDocs.length === 0) {
            console.log(`[RetrievalService] No semantic contextual matches could be located.`);
            return [];
        }

        // 2. Extract significant keywords from user query
        const keywords = query.toLowerCase().split(/[\s]+/).filter(w => w.length > 3);

        const uniqueMap = new Map();

        // 3. Score, Deduplicate, and Boot
        for (let i = 0; i < rawDocs.length; i++) {
            const doc = rawDocs[i];
            const content = doc.pageContent;
            
            // Remove duplicate chunks mathematically instantly
            if (uniqueMap.has(content)) continue;

            let score = 0;
            const contentLower = (content || '').toLowerCase();
            const filePathLower = (doc.metadata && doc.metadata.filePath ? doc.metadata.filePath : '').toLowerCase();

            // Native vector similarity provides a baseline rank (lower index = closer cosine match)
            score += (25 - i); 

            // Boost score highly if file name matches query keywords directly
            for (const kw of keywords) {
                if (filePathLower.includes(kw)) score += 15; // Massive Context Boost
                if (contentLower.includes(kw)) score += 2;   // Standard Syntax Boost
            }

            uniqueMap.set(content, {
                doc: doc,
                score: score
            });
        }

        // 4. Sort the uniquely scored chunks exclusively by highest hybrid score rank
        const sortedDocs = Array.from(uniqueMap.values())
            .sort((a, b) => b.score - a.score)
            .map(entry => entry.doc);

        // 5. Slice precisely back down to optimal tokens limit limits
        const finalDocs = sortedDocs.slice(0, topK);
        
        const runtimeMs = Date.now() - msStartTimer;
        console.log(`[RetrievalService] Extracted highly-optimized batch of ${finalDocs.length} unique chunks in **${runtimeMs}ms**!`);

        return finalDocs.map(doc => ({
            content: doc.pageContent,
            metadata: doc.metadata
        }));
    }
}

module.exports = new RetrievalService();
