const fs = require('fs').promises;
const path = require('path');
const http = require('http');

class VectorService {
    constructor() {
        // We will store the vectors locally in a JSON file to eliminate Docker/Chroma requirements
        this.dbPath = path.join(__dirname, '../data', 'local_vectors.json');
    }

    async initDb() {
        try {
            const data = await fs.readFile(this.dbPath, 'utf8');
            return JSON.parse(data);
        } catch (e) {
            return []; // Return empty array if DB doesn't exist yet
        }
    }

    async saveDb(data) {
        await fs.mkdir(path.dirname(this.dbPath), { recursive: true });
        await fs.writeFile(this.dbPath, JSON.stringify(data), 'utf8');
    }

    chunkText(text, maxLen = 1000) {
        const chunks = [];
        let i = 0;
        while (i < text.length) {
            chunks.push(text.slice(i, i + maxLen));
            i += maxLen - 100; // 100 char overlap
        }
        return chunks;
    }

    async generateEmbedding(text) {
        return new Promise((resolve, reject) => {
            const payload = JSON.stringify({
                model: 'nomic-embed-text', // Or llama3 if installed
                prompt: text
            });

            const req = http.request({
                hostname: 'localhost',
                port: 11434,
                path: '/api/embeddings',
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
            }, (res) => {
                let data = '';
                res.on('data', chunk => data += chunk);
                res.on('end', () => {
                    try {
                        const parsed = JSON.parse(data);
                        resolve(parsed.embedding);
                    } catch (e) {
                        resolve(null);
                    }
                });
            });

            req.on('error', (err) => resolve(null));
            req.write(payload);
            req.end();
        });
    }

    // Mathematical Cosine Similarity
    cosineSimilarity(vecA, vecB) {
        let dotProduct = 0;
        let normA = 0;
        let normB = 0;
        for (let i = 0; i < vecA.length; i++) {
            dotProduct += vecA[i] * vecB[i];
            normA += vecA[i] * vecA[i];
            normB += vecB[i] * vecB[i];
        }
        if (normA === 0 || normB === 0) return 0;
        return dotProduct / (Math.sqrt(normA) * Math.sqrt(normB));
    }

    async indexFiles(repoData) {
        // Complete overwrite indexing for simplicity
        const db = [];
        let globalIndex = 0;

        for (const file of repoData) {
            const chunks = this.chunkText(file.content);
            for (let i = 0; i < chunks.length; i++) {
                const chunkText = chunks[i];
                const vec = await this.generateEmbedding(chunkText);
                if (vec) {
                    db.push({
                        id: `id_${globalIndex}`,
                        embedding: vec,
                        content: chunkText,
                        metadata: { source: file.path, chunkIndex: i }
                    });
                    globalIndex++;
                }
            }
        }

        if (db.length > 0) {
            await this.saveDb(db);
        }
        return globalIndex;
    }

    async searchSimilar(queryText, topK = 5) {
        const queryEmbedding = await this.generateEmbedding(queryText);
        if (!queryEmbedding) return [];

        const db = await this.initDb();
        if (db.length === 0) return [];

        // Score all chunks based on exact mathematical similarity
        const scoredChunks = db.map(doc => {
            return {
                ...doc,
                score: this.cosineSimilarity(queryEmbedding, doc.embedding)
            };
        });

        // Sort descending
        scoredChunks.sort((a, b) => b.score - a.score);

        // Map format back to what aiController expects
        return scoredChunks.slice(0, topK).map(doc => ({
            content: doc.content,
            metadata: doc.metadata,
            score: doc.score
        }));
    }
}

module.exports = new VectorService();
