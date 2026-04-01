const fs = require('fs');
const path = require('path');
const fileLoader = require('../utils/fileLoader');

/**
 * FileService: IO and Workspace Module
 * Manages recursive file loading, batch writes, and sandbox operations.
 */
class FileService {
    /**
     * Recursively reads a directory and returns file names/paths
     */
    async listProjectFiles(dirPath) {
        console.log(`[FileService] 📂 Scanning: ${dirPath}`);
        const docs = await fileLoader.loadDocuments(dirPath);
        return docs.map(d => d.path);
    }

    /**
     * Batch writes generated files to a target directory
     */
    async writeBatch(targetRoot, files) {
        console.log(`[FileService] ✍️ Writing batch of ${files.length} files to: ${targetRoot}`);
        const writtenPaths = [];

        for (const file of files) {
            const fullPath = path.join(targetRoot, file.path);
            const parentDir = path.dirname(fullPath);

            if (!fs.existsSync(parentDir)) {
                fs.mkdirSync(parentDir, { recursive: true });
            }

            fs.writeFileSync(fullPath, file.content);
            writtenPaths.push(file.path);
        }

        return writtenPaths;
    }

    /**
     * Reads the entire content of a file
     */
    readFile(filePath) {
        if (!fs.existsSync(filePath)) return null;
        return fs.readFileSync(filePath, 'utf8');
    }
}

module.exports = new FileService();
