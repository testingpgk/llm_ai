const { Chroma } = require("@langchain/community/vectorstores/chroma");
const embeddingsService = require('./embeddingsService');

class VectorStoreService {
    constructor() {
        this.embeddings = embeddingsService.getEngine();
        this.collectionName = "repo_local_storage";
        this.url = "http://localhost:8000";
        this._cachedStore = null; // Persistent connection cache
    }

    /**
     * Returns a cached Chroma store instance — avoids reconnecting on every query
     */
    async _getStore() {
        if (!this._cachedStore) {
            console.log(`[VectorStore] Establishing persistent Chroma connection...`);
            this._cachedStore = await Chroma.fromExistingCollection(this.embeddings, {
                collectionName: this.collectionName,
                url: this.url,
            });
        }
        return this._cachedStore;
    }

    /**
     * Store chunk arrays into ChromaDB.
     */
    async addDocuments(chunks) {
        console.log(`Converting ${chunks.length} chunks into embeddings and pushing to Local Chroma...`);
        
        const documents = chunks.map(chunk => ({
            pageContent: chunk.content,
            metadata: chunk.metadata
        }));

        await Chroma.fromDocuments(documents, this.embeddings, {
            collectionName: this.collectionName,
            url: this.url,
        });
        
        // Invalidate cache after new documents are added
        this._cachedStore = null;
        console.log("Embeddings successfully synchronized to Chroma DB!");
    }

    /**
     * Lightning-fast cached vector similarity search
     */
    async similaritySearch(query, k = 5) {
        const store = await this._getStore();
        return await store.similaritySearch(query, k);
    }
}

module.exports = new VectorStoreService();
