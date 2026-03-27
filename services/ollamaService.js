const axios = require("axios");

const OLLAMA_URL = "http://localhost:11434/api/generate";

async function generateResponse(prompt, model = "llama3:8b") {
    try {
        const response = await axios.post(OLLAMA_URL, {
            model,
            prompt,
            stream: false,
        });

        return response.data.response;
    } catch (error) {
        const code = error.code || (error.cause && error.cause.code);
        const status = error.response ? error.response.status : null;
        const responseData = error.response ? error.response.data : null;
        
        if (code === 'ECONNREFUSED') {
            throw new Error(`Ollama is not running. Please start Ollama and ensure it is listening on port 11434.`);
        }
        if (status === 404) {
            throw new Error(`Model not found or API endpoint missing. If you're using a new model, run: ollama pull ${model}`);
        }
        
        // Detailed error from Ollama body
        if (responseData && responseData.error) {
            throw new Error(`Ollama Error (${status || 'unknown'}): ${responseData.error}`);
        }

        throw new Error(`Ollama Error: ${error.message}`);
    }
}

async function listLocalModels() {
    try {
        const response = await axios.get("http://localhost:11434/api/tags");
        return response.data.models.map(m => m.name);
    } catch (error) {
        console.error("Error fetching Ollama models:", error.message);
        return ["deepseek-coder", "llama3"]; // Fallback
    }
}

module.exports = { generateResponse, listLocalModels };