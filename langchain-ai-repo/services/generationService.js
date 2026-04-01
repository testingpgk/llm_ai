const llmService = require('./LlmService');

/**
 * GenerationService: The Synthesis Engine.
 * Transforms architectural plans and logic specs into production-ready code.
 */
class GenerationService {
    /**
     * Generates full code for a set of planned files
     * @param {object} blueprint result from TransformationService ({files: [...]})
     * @param {object} featureMap result from FeatureExtractionService
     * @param {string} targetStack "node" or "dotnet"
     * @param {string} model LLM model name
     */
    async generateCode(blueprint, featureMap, targetStack, model = "deepseek-coder:latest") {
        console.log(`[Generation] ⚡ Synthesizing code for ${blueprint.files.length} files in ${targetStack}...`);

        const systemPrompt = `You are a Lead Software Engineer.
        Your task is to IMPLEMENT the following architectural blueprint using the logic provided.

        BLUEPRINT (Target Structure):
        ${JSON.stringify(blueprint, null, 2)}

        FEATURE MAP (Logic Specification):
        ${JSON.stringify(featureMap, null, 2)}

        IMPLEMENTATION RULES:
        1. Write COMPLETE, WORKING code for EVERY file in the blueprint.
        2. Follow idiomatic best practices for ${targetStack}.
        3. Ensure all generated files work together as a cohesive feature.
        4. Include all necessary imports/requires.
        5. RETURN ONLY VALID JSON. NO MARKDOWN. NO EXPLANATION.

        OUTPUT JSON SCHEMA:
        {
          "files": [
            { "path": "relative/path/to/file.ext", "content": "full_code_here" }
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

            const parsed = JSON.parse(cleanJson);
            
            // Post-processing: sometimes LLMs include backticks inside the JSON content string
            if (parsed.files) {
                parsed.files = parsed.files.map(file => ({
                    path: file.path,
                    content: file.content.replace(/\\n/g, '\n').replace(/\\"/g, '"')
                }));
            }

            return parsed;
        } catch (error) {
            console.error(`[Generation] ❌ Failed to synthesize code:`, error.message);
            return {
                files: []
            };
        }
    }
}

module.exports = new GenerationService();
