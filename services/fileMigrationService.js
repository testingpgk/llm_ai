const fs = require('fs');
const path = require('path');

/**
 * FileMigrationService: The localized Execution Arm.
 * Safely applies batch updates and creations to the filesystem.
 */
class FileMigrationService {
    /**
     * Applies a batch of file changes to the local disk
     * @param {Array} files List of {path: string, content: string}
     * @param {string} rootDir The base directory for applying changes (default: current workspace)
     */
    async applyChanges(files, rootDir = process.cwd()) {
        console.log(`\n[FileMigration] ✍️ Applying ${files.length} changes to: ${rootDir}`);
        const results = {
            updated: [],
            created: [],
            errors: []
        };

        for (const file of files) {
            try {
                // 1. Resolve absolute path
                const fullPath = path.isAbsolute(file.path) 
                    ? file.path 
                    : path.join(rootDir, file.path);
                
                const dir = path.dirname(fullPath);

                // 2. Ensure parent directories exist
                if (!fs.existsSync(dir)) {
                    fs.mkdirSync(dir, { recursive: true });
                    console.log(`[FileMigration] 📂 Created directory: ${path.relative(rootDir, dir)}`);
                }

                // 3. Track if it's an update or creation
                const exists = fs.existsSync(fullPath);
                
                // 4. Write content to disk
                fs.writeFileSync(fullPath, file.content, 'utf8');

                if (exists) {
                    results.updated.push(file.path);
                    console.log(`[FileMigration] ✅ Updated: ${file.path}`);
                } else {
                    results.created.push(file.path);
                    console.log(`[FileMigration] ✨ Created: ${file.path}`);
                }

            } catch (err) {
                console.error(`[FileMigration] ❌ Failed to apply ${file.path}:`, err.message);
                results.errors.push({ path: file.path, error: err.message });
            }
        }

        console.log(`[FileMigration] 🏁 Summary: ${results.created.length} created, ${results.updated.length} updated, ${results.errors.length} failed.\n`);
        return results;
    }
}

module.exports = new FileMigrationService();
