const fs = require('fs').promises;
const path = require('path');
const { loadDocuments } = require('../utils/fileLoader');
const { chunkFiles } = require('../utils/chunker');
const vectorStoreService = require('./vectorStoreService');

class IndexingService {
    /**
     * Orchestrates the full indexing pipeline natively wrapped behind Hash-Differential Synchronizing
     * @param {string} folderPath Absolute path to the repository directory
     */
    async indexRepository(folderPath) {
        console.log(`[Indexer] Initiating intelligent scan for repository at: ${folderPath}`);
        
        // 1. Load active code files strictly ignoring node_modules, etc.
        const loadedFiles = await loadDocuments(folderPath);
        console.log(`[Indexer] Successfully extracted ${loadedFiles.length} standard syntax files.`);
        
        if (loadedFiles.length === 0) {
            console.log(`[Indexer] No valid code blobs located targeting indexing criteria.`);
            return 0;
        }

        // 2. Diff Cache Synchronization Map - Safely verify what fundamentally changed
        const cacheMapPath = path.join(__dirname, '../.rag_cache.json');
        let cacheDB = {};
        try {
            const memoryDisk = await fs.readFile(cacheMapPath, 'utf8');
            cacheDB = JSON.parse(memoryDisk);
        } catch { /* Suppress crash explicitly if this is the first cache boot initialization */ }

        // Filter files that retain their MD5 signature absolutely unscathed from the core cache layout
        const changedFiles = loadedFiles.filter(file => cacheDB[file.path] !== file.hash);

        if (changedFiles.length === 0) {
            console.log(`[Indexer] 100% Core Cache Hit. All files unchanged since previous index loop. Synchronization bypassed entirely!`);
            return 0; // Return gracefully without LLM load
        }

        console.log(`[Indexer] Differential Hash Match Passed! ${changedFiles.length} modified syntax blob(s) targeted for indexing...`);

        // 3. Chunk the fundamentally modified files
        const chunks = chunkFiles(changedFiles);
        console.log(`[Indexer] Sliced cleanly into ${chunks.length} dense mathematical overlapping chunks.`);
        
        // 4. Matrix Generation natively into Chroma local DB via LangChain integrations
        console.log(`[Indexer] Matrix Generation: Submitting ${chunks.length} chunks to Vector Store...`);
        await vectorStoreService.addDocuments(chunks);
        
        // 5. Hard Synchronize MD5 tracking state successfully ensuring caching matches the Chroma instance
        for (const file of changedFiles) {
            cacheDB[file.path] = file.hash;
        }
        await fs.writeFile(cacheMapPath, JSON.stringify(cacheDB, null, 2));

        console.log(`[Indexer] Architecture specifically updated against modified files! Hash sequence saved persistently.`);
        return chunks.length;
    }
    /**
     * Indexes a specific directory with a target project name (Used for Remote Repos)
     */
    async indexDirectory(folderPath, projectName) {
        console.log(`[Indexer] Indexing directory: ${folderPath} as project: ${projectName}`);
        
        // 1. Load files (Recursive)
        const loadedFiles = await loadDocuments(folderPath);
        
        // Force override the project metadata for these files
        loadedFiles.forEach(f => f.project = projectName);

        if (loadedFiles.length === 0) return 0;

        // 2. Chunk (No cache check for remote/temp indexing)
        const chunks = chunkFiles(loadedFiles);
        
        // 3. Add to Vector Store
        await vectorStoreService.addDocuments(chunks);
        
        console.log(`[Indexer] Successfully indexed ${chunks.length} chunks for remote project: ${projectName}`);
        return chunks.length;
    }
}

module.exports = new IndexingService();
