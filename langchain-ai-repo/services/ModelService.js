const http = require('http');

/**
 * ModelService: Centralized model management
 * Handles discovery of available Ollama models and selection of defaults.
 */
class ModelService {
    constructor() {
        this.baseUrl = "http://127.0.0.1:11434/api/tags";
        this.cachedModels = null;
        this.lastFetch = 0;
        this.CACHE_DURATION = 30000;
    }

    async getModels() {
        const now = Date.now();
        if (this.cachedModels && (now - this.lastFetch < this.CACHE_DURATION)) {
            return this.cachedModels;
        }

        try {
            const data = await new Promise((resolve, reject) => {
                const req = http.get(this.baseUrl, (resp) => {
                    if (resp.statusCode !== 200) {
                        reject(new Error(`HTTP ${resp.statusCode}`));
                        return;
                    }
                    let body = '';
                    resp.on('data', chunk => body += chunk);
                    resp.on('end', () => resolve(body));
                });
                req.on('error', reject);
                req.setTimeout(2000, () => { req.destroy(); reject(new Error("Timeout after 2s")); });
            });

            const parsed = JSON.parse(data);
            const names = (parsed.models || [])
                .map(m => m.name)
                .filter(name => !name.toLowerCase().includes('embed'));
            
            this.cachedModels = names;
            this.lastFetch = now;
            return names;
        } catch (e) {
            console.warn(`[ModelService] ⚠️ Failed to fetch models: ${e.message}`);
            return this.cachedModels || [];
        }
    }

    async getAvailableModels() {
        return this.getModels();
    }

    async resolveModelAlias(requestedName) {
        if (!requestedName) return this.getDefaultModel();
        
        const models = await this.getModels();
        if (models.includes(requestedName)) return requestedName;

        const baseRequested = requestedName.split(':')[0];
        
        // Exact base match logic (e.g. llama3:8b -> llama3:latest)
        const bestMatch = models.find(m => m.startsWith(baseRequested + ':') || m === baseRequested);
        if (bestMatch) {
            console.log(`[ModelService] 🧠 Aliasing ${requestedName} -> ${bestMatch}`);
            return bestMatch;
        }

        const fuzzyMatch = models.find(m => m.toLowerCase().includes(baseRequested.toLowerCase()));
        if (fuzzyMatch) {
            console.log(`[ModelService] 🧠 Fuzzy Aliasing ${requestedName} -> ${fuzzyMatch}`);
            return fuzzyMatch;
        }

        return this.getDefaultModel();
    }

    async getDefaultModel() {
        const models = await this.getModels();
        if (models && models.length > 0) {
            const priorities = ['llama3:latest', 'llama3', 'mistral', 'gemma', 'qwen', 'phi'];
            for (const p of priorities) {
                const match = models.find(m => m === p || m.startsWith(p + ':'));
                if (match) return match;
            }
            return models[0];
        }
        return "llama3:latest";
    }
}

module.exports = new ModelService();
