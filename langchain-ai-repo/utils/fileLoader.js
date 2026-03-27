const fs = require('fs').promises;
const path = require('path');
const crypto = require('crypto');

const MAX_FILE_SIZE = 500 * 1024; // 50KB limit

// Folders to skip entirely during recursive scanning
const IGNORE_DIRS = ['node_modules', '.git', 'dist', '.vscode', '.tmp', 'langchain-ai-repo'];

// Files to skip
const IGNORE_FILES = ['.rag_cache.json', 'package-lock.json'];

// Allowed file extensions for code indexing
const ALLOWED_EXTENSIONS = /\.(js|ts|json|html|css|py|md)$/i;

async function loadDocuments(dirPath) {
    let result = [];

    try {
        const files = await fs.readdir(dirPath);

        for (const file of files) {
            const fullPath = path.join(dirPath, file);

            // Skip ignored directories
            if (IGNORE_DIRS.includes(file)) continue;

            // Skip ignored files
            if (IGNORE_FILES.includes(file)) continue;

            const stat = await fs.stat(fullPath);

            if (stat.isDirectory()) {
                const subDocs = await loadDocuments(fullPath);
                result = result.concat(subDocs);
            } else {
                if (ALLOWED_EXTENSIONS.test(fullPath)) {
                    if (stat.size <= MAX_FILE_SIZE) {
                        try {
                            const content = await fs.readFile(fullPath, 'utf8');
                            // Generate MD5 hash for change detection
                            const hash = crypto.createHash('md5').update(content).digest('hex');

                            result.push({
                                path: fullPath,
                                content: content,
                                hash: hash
                            });
                        } catch (err) {
                            console.error(`[FileLoader] Error reading ${fullPath}:`, err.message);
                        }
                    } else {
                        console.log(`[FileLoader] Skipped large file: ${file} (${(stat.size / 1024).toFixed(1)}KB > 50KB limit)`);
                    }
                }
            }
        }
    } catch (e) {
        console.error(`[FileLoader] Error scanning ${dirPath}:`, e.message);
    }

    return result;
}

module.exports = { loadDocuments };
