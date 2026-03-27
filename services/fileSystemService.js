const fs = require('fs').promises;
const path = require('path');

let PROJECT_ROOT = path.resolve(__dirname, '..');

const listAllFiles = async (dir = PROJECT_ROOT) => {
    let results = [];
    try {
        const list = await fs.readdir(dir, { withFileTypes: true });
        for (const file of list) {
            if (file.name === 'node_modules' || file.name === '.git' || file.name === '.next' || file.name === 'dist') continue;
            const res = path.resolve(dir, file.name);
            if (file.isDirectory()) {
                results = results.concat(await listAllFiles(res));
            } else {
                results.push(path.relative(PROJECT_ROOT, res));
            }
        }
    } catch (error) {
        console.error(`Error listing files in ${dir}:`, error.message);
    }
    return results;
};

const getFileContent = async (filePath) => {
    const fullPath = path.resolve(PROJECT_ROOT, filePath);
    if (!fullPath.startsWith(PROJECT_ROOT)) {
        throw new Error('Access denied: Path is outside project root');
    }
    return await fs.readFile(fullPath, 'utf8');
};

const saveFileContent = async (filePath, content) => {
    const fullPath = path.resolve(PROJECT_ROOT, filePath);
    // Ensure parent directory exists
    const dir = path.dirname(fullPath);
    await fs.mkdir(dir, { recursive: true });
    
    if (!fullPath.startsWith(PROJECT_ROOT)) {
        throw new Error('Access denied: Path is outside project root');
    }
    await fs.writeFile(fullPath, content, 'utf8');
};

const setProjectRoot = (newPath) => {
    PROJECT_ROOT = path.resolve(newPath);
    return PROJECT_ROOT;
};

const getProjectRoot = () => PROJECT_ROOT;

const getWholeProjectContext = async () => {
    const files = await listAllFiles();
    let fullContext = "";
    for (const file of files) {
        if (file.includes('node_modules') || file.includes('.git') || file.includes('package-lock.json')) continue;
        try {
            const content = await getFileContent(file);
            if (content.length > 5000) continue; // Further limit for context
            fullContext += `\n--- File: ${file} ---\n${content}\n`;
        } catch (e) {}
    }
    return fullContext;
};

module.exports = {
    listAllFiles,
    getFileContent,
    saveFileContent,
    setProjectRoot,
    getProjectRoot,
    getWholeProjectContext
};
