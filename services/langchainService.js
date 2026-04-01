const { Ollama } = require("@langchain/ollama");
const modelService = require('./ModelService');

class LangChainService {
    constructor() {
        this._modelCache = new Map();
    }

    async askLLM(prompt, modelInput = null) {
        const modelName = await modelService.resolveModelAlias(modelInput);
        const maxRetries = 3;
        let lastError = null;

        for (let attempt = 1; attempt <= maxRetries; attempt++) {
            try {
                if (attempt > 1) {
                    console.log(`[LLM] 🔄 Retry attempt ${attempt}/${maxRetries} for: ${modelName}...`);
                    await new Promise(resolve => setTimeout(resolve, 1000 * attempt));
                }

                // 🚀 OPTIMIZATION: Reuse existing model instance to avoid handshake/load overhead
                let model = this._modelCache.get(modelName);
                
                if (!model) {
                    console.log(`[LLM] 🧊 Cold Start: Initializing new Ollama instance for: ${modelName} (Strict Temp: 0.1)`);
                    model = new Ollama({
                        baseUrl: "http://localhost:11434",
                        model: modelName,
                        temperature: 0.1, // Phase 2: Lower temperature for code stability
                        headersTimeout: 600000,
                        bodyTimeout: 600000
                    });
                    this._modelCache.set(modelName, model);
                } else {
                    console.log(`[LLM] 🔥 Hot Cache: Reusing existing Ollama instance for: ${modelName}`);
                }

                console.log(`[LLM] Thinking (${modelName})...`);
                return await model.invoke(prompt);

            } catch (err) {
                lastError = err;
                console.error(`[LLM] ❌ Attempt ${attempt} failed: ${err.message}`);
                // Don't retry if the model itself isn't found
                if (err.message.includes('404') || err.message.includes('not found')) break;
                if (attempt === maxRetries) break;
            }
        }
        throw new Error(`LLM call failed after ${maxRetries} attempts. [Last Error: ${lastError.message}]`);
    }

    async *streamLLM(prompt, modelInput = null) {
        const modelName = await modelService.resolveModelAlias(modelInput);
        
        try {
            let model = this._modelCache.get(modelName);
            if (!model) {
                model = new Ollama({
                    baseUrl: "http://localhost:11434",
                    model: modelName,
                    temperature: 0.1,
                    headersTimeout: 600000,
                    bodyTimeout: 600000
                });
                this._modelCache.set(modelName, model);
            }

            console.log(`[LLM] Streaming (${modelName})...`);
            const stream = await model.stream(prompt);
            for await (const chunk of stream) {
                yield chunk;
            }
        } catch (err) {
            console.error(`[LLM] ❌ Streaming failed: ${err.message}`);
            throw err;
        }
    }
}

module.exports = new LangChainService();
