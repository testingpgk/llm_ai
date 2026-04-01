const llmService = require('./LlmService');

/**
 * IntentParserService: Translates natural language into machine-readable tasks.
 * Uses a local LLM to extract source, target, and feature intent.
 */
class IntentParserService {
    /**
     * Parses a user prompt into a structured JSON intent
     * @param {string} userPrompt The raw text from the user
     * @param {string} model The Ollama model to use
     */
    async parse(userPrompt, model = "deepseek-coder:latest") {
        console.log(`[IntentParser] 🧠 Parsing intent for: "${userPrompt.substring(0, 50)}..."`);

        const systemPrompt = `You are a strict Intent Parser for an AI Migration Agent.
        Your task is to extract the following fields from the user's prompt as JSON:
        - task_type: "analyze" (asking questions), "edit" (modifying files), "transform" (moving logic between projects)
        - source_project: The name of the project to READ FROM
        - target_project: The name of the project to WRITE TO
        - feature: The specific functionality or logic to be migrated/analyzed

        RULES:
        1. RETURN ONLY VALID JSON.
        2. DO NOT INCLUDE ANY EXPLANATION OR MARKDOWN FENCES.
        3. If a field is missing, use an empty string.

        USER PROMPT:
        "${userPrompt}"

        OUTPUT JSON:`;

        try {
            const rawResponse = await llmService.ask(systemPrompt, model);
            
            // Cleanup: LLMs sometimes still include markdown or "Here is the JSON..."
            let cleanJson = rawResponse.trim();
            if (cleanJson.includes('```')) {
                const match = cleanJson.match(/```(?:json)?\n([\s\S]*?)```/);
                if (match && match[1]) {
                    cleanJson = match[1].trim();
                }
            }
            // If the LLM output starts with conversational text before the JSON
            const firstBrace = cleanJson.indexOf('{');
            const lastBrace = cleanJson.lastIndexOf('}');
            if (firstBrace !== -1 && lastBrace !== -1) {
                cleanJson = cleanJson.substring(firstBrace, lastBrace + 1);
            }

            return JSON.parse(cleanJson);
        } catch (error) {
            console.error(`[IntentParser] ❌ Failed to parse intent:`, error.message);
            // Fallback safe object
            return {
                task_type: "analyze",
                source_project: "",
                target_project: "",
                feature: userPrompt
            };
        }
    }
}

module.exports = new IntentParserService();
