const { Ollama } = require("@langchain/ollama");

class LangChainService {
    async askLLM(prompt, modelName = "llama3:8b") {
        console.log(`[LLM] Spinning up Ollama dynamic instance on model: ${modelName}`);
        
        // Dynamically create instance per request 
        const model = new Ollama({
            baseUrl: "http://localhost:11434",
            model: modelName,
            temperature: 0.2,
        });

        console.log("Thinking...");
        return await model.invoke(prompt);
    }
}

module.exports = new LangChainService();
