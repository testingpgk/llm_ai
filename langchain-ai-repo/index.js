const path = require('path');
const { loadDocuments } = require('./utils/fileLoader');
const { chunkFiles } = require('./utils/chunker');
const vectorStoreService = require('./services/vectorStoreService');
const langchainService = require('./services/langchainService');

async function main() {
    console.log("=========================================");
    console.log("   LangChain + Ollama Repo AI Agent      ");
    console.log("=========================================");

    const COMMAND = process.argv[2]; 

    // If no command is explicitly provided, default to executing the Indexing sequence
    if (!COMMAND || COMMAND === "index") {
        // Point to the root directory for standard indexing
        const targetRepo = path.join(__dirname, '../ai-extension'); 
        
        console.log(`Step 1: Orchestrating Database Synchronization...`);
        const indexingService = require('./services/indexingService');
        
        // This flawlessly executes Load -> Chunk -> Embed -> DB Store
        await indexingService.indexRepository(targetRepo);
        
        console.log("\n[SUCCESS] Repository perfectly synchronized through LangChain CLI.");
        process.exit(0);
    } else if (COMMAND === "ask") {
        const question = process.argv[3];
        if (!question) {
            console.error("Please provide a question. Example: node index.js ask 'What does index.js do?'");
            return;
        }

        console.log(`Executing QA Pipeline for Query: "${question}"`);
        
        const qaService = require('./services/qaService');
        const answer = await qaService.answerQuery(question);
        
        console.log("\n--- AI RESPONSE ---");
        console.log(answer);
        console.log("-------------------\n");
    } else {
        console.log("Available Commands:");
        console.log("  node index.js index");
        console.log("  node index.js ask \"Your question here\"");
    }
}

main().catch(err => {
    console.error("Fatal Error:", err);
});
