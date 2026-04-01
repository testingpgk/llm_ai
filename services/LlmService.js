const langchainService = require('./langchainService');
const modelService = require('./ModelService');

/**
 * LlmService: Intelligence module
 * Handles LLM prompting, model management, and structured response parsing.
 */
class LlmService {
    /**
     * Standardized prompt to the local LLM
     */
    async ask(prompt, modelInput = null) {
        const model = modelInput || await modelService.getDefaultModel();
        console.log(`[LlmService] 🤖 Querying LLM (${model})...`);
        try {
            return await langchainService.askLLM(prompt, model);
        } catch (e) {
            console.error(`[LlmService] ❌ LLM Error:`, e.message);
            throw new Error(`LLM Communication failure: ${e.message}`);
        }
    }

    /**
     * Specialized method for parsing JSON logic/specifications
     */
    async askJson(prompt, modelInput = null) {
        const model = modelInput || await modelService.getDefaultModel();
        const res = await this.ask(prompt, model);
        try {
            // Robust cleanup of markdown blocks if present
            const cleanRes = res.replace(/```json|```/g, '').trim();
            return JSON.parse(cleanRes);
        } catch (e) {
            console.error(`[LlmService] ⚠️ JSON Parse failed for result.`);
            return null; // Return null to allow fallback in the orchestrator
        }
    }
}

module.exports = new LlmService();
