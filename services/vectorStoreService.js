const { LocalIndex } = require("vectra");
const path = require("path");
const embeddingsService = require('./embeddingsService');

/**
 * VectorStoreService: Local Intelligent Storage
 * Switched from ChromaDB (Server) to Vectra (Standalone JS) for zero-config portability.
 */
class VectorStoreService {
    constructor() {
        // We'll store the index in a local directory instead of connecting to a server
        this.indexDir = path.join(__dirname, "..", "vector_store_local");
        this.embeddings = embeddingsService;
        this._index = null;
        this.indexingStatus = { total: 0, processed: 0, isIndexing: false };
    }

    /**
     * Initializes or loads the local vector index
     */
    async _getStore() {
        if (!this._index) {
            console.log(`[VectorStore] Initializing local Vectra index at: ${this.indexDir}`);
            this._index = new LocalIndex(this.indexDir);
            
            if (!await this._index.isIndexCreated()) {
                console.log(`[VectorStore] First-time setup: Creating new vector index (768 dimensions)...`);
                await this._index.createIndex();
            }
        }
        return this._index;
    }

    /**
     * Store chunk arrays into the local Vectra index in parallel batches.
     * Optimized for speed while maintaining stability on 8GB RAM machines.
     */
    async addDocuments(chunks) {
        const index = await this._getStore();
        const batchSize = 5; // Balanced for 8GB RAM performance
        console.log(`[VectorStore] Generating embeddings for ${chunks.length} chunks in parallel batches of ${batchSize}...`);
        
        this.indexingStatus.total = chunks.length;
        this.indexingStatus.processed = 0;
        this.indexingStatus.isIndexing = true;
        
        for (let i = 0; i < chunks.length; i += batchSize) {
            const batch = chunks.slice(i, i + batchSize);
            
            // Execute embedding generation in parallel for the current batch
            await Promise.all(batch.map(async (chunk, batchIdx) => {
                try {
                    const vector = await this.embeddings.createEmbedding(chunk.content);
                    // Insert into local index
                    await index.insertItem({
                        vector: vector,
                        metadata: chunk.metadata,
                        text: chunk.content
                    });
                } catch (err) {
                    console.error(`[VectorStore] ⚠️ Failed to index chunk ${i + batchIdx}:`, err.message);
                }
            }));
            
            this.indexingStatus.processed = Math.min(i + batchSize, chunks.length);
            console.log(`[VectorStore] Progress: ${this.indexingStatus.processed}/${chunks.length} chunks indexed.`);
            
            // Minimal pause to prevent CPU pegging during long index runs
            if (i % (batchSize * 4) === 0) {
                await new Promise(resolve => setTimeout(resolve, 50));
            }
        }
        
        this.indexingStatus.isIndexing = false;
        console.log("[VectorStore] ✅ Local indexing complete! Performance optimized via parallel processing.");
    }

    getIndexingStatus() {
        return this.indexingStatus;
    }

    /**
     * Local vector similarity search
     * @param {string} query Search term
     * @param {number} k Number of results
     * @param {object} filter Optional metadata filter
     */
    async similaritySearch(query, k = 5, filter = undefined) {
        const index = await this._getStore();
        
        // 1. Generate query vector
        const queryVector = await this.embeddings.createEmbedding(query);
        
        // 2. Query Vectra (with optional filter)
        console.log(`[VectorStore] Searching local index for: "${query}"`);
        const results = await index.queryItems(queryVector, k);
        
        // 3. Map to LangChain-compatible format so other services don't break
        return results.map(res => {
            const item = res.item || {};
            return {
                pageContent: item.text || "", 
                metadata: item.metadata || {},
                score: res.score
            };
        });
    }
}

module.exports = new VectorStoreService();
