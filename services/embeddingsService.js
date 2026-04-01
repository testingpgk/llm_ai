const { OllamaEmbeddings } = require("@langchain/ollama");

class EmbeddingsService {
    constructor() {
        this.embeddings = new OllamaEmbeddings({
            model: "nomic-embed-text", 
            baseUrl: "http://localhost:11434", 
            maxConcurrency: 10,
            requestOptions: { timeout: 30000 }, // 30s safety timeout
        });
    }

    /**
     * Generates a rapid mathematical vector representation for a single text explicitly used for RAG Queries
     * @param {string} text The user's semantic query or short string
     */
    async createEmbedding(text) {
        console.log(`[EmbeddingsService] Generating single vector embedding...`);
        return await this.embeddings.embedQuery(text);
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
