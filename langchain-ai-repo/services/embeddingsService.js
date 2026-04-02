const { OllamaEmbeddings } = require("@langchain/ollama");

class EmbeddingsService {
    constructor() {
        this.embeddings = new OllamaEmbeddings({
            model: "nomic-embed-text", 
            baseUrl: "http://127.0.0.1:11434", 
            maxConcurrency: 10,
            requestOptions: { timeout: 30000 }, // 30s safety timeout
        });

        // Small in-memory LRU cache for query embeddings (cuts repeated latency)
        this._cache = new Map(); // key -> vector
        this._maxCacheEntries = 256;
    }

    _cacheGet(key) {
        if (!this._cache.has(key)) return null;
        const val = this._cache.get(key);
        // refresh LRU
        this._cache.delete(key);
        this._cache.set(key, val);
        return val;
    }

    _cacheSet(key, val) {
        if (this._cache.has(key)) this._cache.delete(key);
        this._cache.set(key, val);
        while (this._cache.size > this._maxCacheEntries) {
            const oldestKey = this._cache.keys().next().value;
            this._cache.delete(oldestKey);
        }
    }

    /**
     * Generates a rapid mathematical vector representation for a single text explicitly used for RAG Queries
     * @param {string} text The user's semantic query or short string
     */
    async createEmbedding(text) {
        const normalized = (text || '').toString().trim().slice(0, 10_000);
        const key = `q:${normalized}`;
        const cached = this._cacheGet(key);
        if (cached) return cached;

        console.log(`[EmbeddingsService] Generating single vector embedding...`);
        const vec = await this.embeddings.embedQuery(normalized);
        this._cacheSet(key, vec);
        return vec;
    }

    /**
     * Batch processes an entire array of raw strings into dense embeddings efficiently
     * @param {Array<string>} chunks Array of raw string texts mapped from the chunk utility
     */
    async embedDocuments(chunks) {
        console.log(`[EmbeddingsService] Batch embedding ${chunks.length} documents...`);
        return await this.embeddings.embedDocuments(chunks);
    }

    /**
     * Exposes the raw LangChain Embeddings instance so native libraries like Chroma 
     * can continue structurally hooking into it directly for seamless storage arrays.
     */
    getEngine() {
        return this.embeddings;
    }
}

module.exports = new EmbeddingsService();
