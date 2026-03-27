const fs = require('fs').promises;
const path = require('path');

const PROJECT_ROOT = process.cwd();
const ALLOWED_EXTENSIONS = ['.js', '.ts', '.json', '.html', '.css', '.md'];
const MAX_FILE_SIZE = 100 * 1024; // 100KB

class FileService {
    validatePath(filePath) {
        const absolutePath = path.resolve(PROJECT_ROOT, filePath);
        if (!absolutePath.startsWith(PROJECT_ROOT)) {
            throw new Error("Access denied: Path is outside project root");
        }
        
        const ext = path.extname(absolutePath);
        if (!ALLOWED_EXTENSIONS.includes(ext) && ext !== '') {
            throw new Error(`Unsupported file type: ${ext || 'None'}`);
        }
        
        return absolutePath;
    }

    async validateSize(absolutePath) {
        try {
            const stats = await fs.stat(absolutePath);
            if (stats.size > MAX_FILE_SIZE) {
                throw new Error("File too large. Maximum size is 100KB");
            }
        } catch (err) {
            if (err.code === 'ENOENT') return; // New file
            throw err;
        }
    }

    async checkExists(absolutePath) {
        try {
            await fs.access(absolutePath);
            return true;
        } catch {
            return false;
        }
    }

    async backupFile(absolutePath) {
        if (await this.checkExists(absolutePath)) {
            const backupPath = `${absolutePath}.bak`;
            await fs.copyFile(absolutePath, backupPath);
            return backupPath;
        }
        return null;
    }

    async readFile(filePath) {
        const absolutePath = this.validatePath(filePath);
        await this.validateSize(absolutePath);
        if (!(await this.checkExists(absolutePath))) {
            throw new Error(`File not found: ${filePath}`);
        }
        return fs.readFile(absolutePath, 'utf8');
    }

    async writeFile(filePath, content) {
        const absolutePath = this.validatePath(filePath);
        await fs.mkdir(path.dirname(absolutePath), { recursive: true });
        await fs.writeFile(absolutePath, content, 'utf8');
        return absolutePath;
    }
}

module.exports = new FileService();
