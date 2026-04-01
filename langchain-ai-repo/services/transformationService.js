const llmService = require('./LlmService');

/**
 * TransformationService: The Architectural Blueprint engine.
 * Maps extracted JSON logic into a stack-idiomatic file structure.
 */
class TransformationService {
    /**
     * Creates a file-level transformation plan
     * @param {object} extractedJson Result from FeatureExtractionService
     * @param {string} targetStack "node" or "dotnet"
     * @param {string} model LLM model name
     */
    async createPlan(extractedJson, targetStack, model = "deepseek-coder:latest") {
        console.log(`[Transformation] 📐 Architecting ${targetStack} blueprint for extracted feature...`);

        const systemPrompt = `You are a Senior System Architect.
        Plan a file structure to implement the following logic in a ${targetStack} project.

        LOGIC SPECIFICATION:
        ${JSON.stringify(extractedJson, null, 2)}

        RULES:
        1. Use idiomatic patterns for ${targetStack} (e.g., Controllers/Models/Services).
        2. Assign a "type" to each file (e.g., "model", "route", "service", "middleware").
        3. DO NOT generate code yet. Just the file paths and their purposes.
        4. RETURN ONLY VALID JSON. NO EXPLANATION.

        OUTPUT JSON SCHEMA:
        {
          "files": [
            { "path": "relative/path/to/file.ext", "type": "model | route | service | etc" }
          ]
        }

        OUTPUT JSON:`;

        try {
            const rawResponse = await llmService.ask(systemPrompt, model);
            
            // Cleanup LLM output
            let cleanJson = rawResponse.trim();
            const firstBrace = cleanJson.indexOf('{');
            const lastBrace = cleanJson.lastIndexOf('}');
            
            if (firstBrace !== -1 && lastBrace !== -1) {
                cleanJson = cleanJson.substring(firstBrace, lastBrace + 1);
            }

            return JSON.parse(cleanJson);
        } catch (error) {
            console.error(`[Transformation] ❌ Failed to create blueprint:`, error.message);
            return {
                files: [
                    { path: "migration_manifest.txt", type: "error_report" }
                ]
            };
        }
    }
}

module.exports = new TransformationService();
