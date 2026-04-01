const llmService = require('./LlmService');

/**
 * FeatureExtractionService: Maps raw code to architectural specifications.
 * Identifies data structures, API endpoints, business logic, and security roles.
 */
class FeatureExtractionService {
    /**
     * Extracts a structured feature map from code chunks
     * @param {Array} chunks List of {content: string, filePath: string}
     * @param {string} model LLM model name
     */
    async extractFeature(chunks, model = "deepseek-coder:latest") {
        console.log(`[FeatureExtraction] 🧬 Mapping architectural footprint from ${chunks.length} chunks...`);

        // Format chunks for the prompt
        const context = chunks.map(c => `--- FILE: ${c.filePath} ---\n${c.content}`).join('\n\n');

        const systemPrompt = `You are a strict Software Architect. Analyze the provided code context and EXTRACT the technical implementation details.

        CONTEXT:
        ${context}

        EXTRACTION RULES:
        1. Extract ONLY what is explicitly defined in the code.
        2. DO NOT make assumptions or invent functionality.
        3. If a section has no data, return an empty array [].
        4. RETURN ONLY VALID JSON. NO MARKDOWN. NO EXPLANATION.

        OUTPUT JSON SCHEMA:
        {
          "tables": ["Database table names, schemas, or models found"],
          "apis": ["API endpoints, routes, or controller methods found"],
          "logic": ["Core business rules, algorithms, or complex logic flows"],
          "roles": ["Permission names, security groups, or access levels found"]
        }

        OUTPUT JSON:`;

        try {
            const rawResponse = await llmService.ask(systemPrompt, model);
            
            // Robust handle for markdown fences if the LLM violates "JSON ONLY"
            let cleanJson = rawResponse.trim();
            const firstBrace = cleanJson.indexOf('{');
            const lastBrace = cleanJson.lastIndexOf('}');
            
            if (firstBrace !== -1 && lastBrace !== -1) {
                cleanJson = cleanJson.substring(firstBrace, lastBrace + 1);
            }

            return JSON.parse(cleanJson);
        } catch (error) {
            console.error(`[FeatureExtraction] ❌ Failed to extract feature map:`, error.message);
            return {
                tables: [],
                apis: [],
                logic: ["RECOVERY ERROR: Could not parse LLM output"],
                roles: []
            };
        }
    }
}

module.exports = new FeatureExtractionService();
