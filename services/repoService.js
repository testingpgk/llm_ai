const { execSync } = require('child_process');
const path = require('path');
const fs = require('fs');

class RepoService {
    constructor() {
        // Base directory for cloned repositories
        this.baseReposDir = path.join(process.cwd(), 'repos');
        if (!fs.existsSync(this.baseReposDir)) {
            fs.mkdirSync(this.baseReposDir, { recursive: true });
        }
    }

    /**
     * Clones a git repository into a local folder
     * @param {string} url - The repository URL
     * @param {string} token - Optional authentication token for private repos
     * @returns {Promise<object>} - Result of the clone operation
     */
    async cloneRepo(url, token = null) {
        try {
            // 1. Validate Input
            if (!url || typeof url !== 'string') {
                throw new Error("Invalid repository URL provided.");
            }

            // 2. Extract Repo Name
            const repoName = url.split('/').pop().replace('.git', '');
            const targetPath = path.join(this.baseReposDir, repoName);

            // 3. Check if Directory Already Exists
            if (fs.existsSync(targetPath)) {
                return { 
                    success: false, 
                    error: `Repository folder already exists at: ${targetPath}`, 
                    path: targetPath 
                };
            }

            // 4. Handle Private Repos via Token
            let cloneUrl = url;
            if (token) {
                // Insert token into https URL: https://[token]@github.com/...
                if (url.startsWith('https://')) {
                    cloneUrl = url.replace('https://', `https://${token}@`);
                }
            }

            console.log(`[RepoService] 🌐 Cloning ${repoName} into ${targetPath}...`);

            // 5. Execute Git Clone (Capture stderr for better debugging)
            execSync(`git clone "${cloneUrl}" "${targetPath}"`, { stdio: 'pipe' });

            return {
                success: true,
                message: `Repository ${repoName} cloned successfully.`,
                path: targetPath,
                repoName: repoName
            };

        } catch (error) {
            const stderr = error.stderr ? error.stderr.toString() : "";
            console.error(`[RepoService] ❌ Clone Failed:`, error.message, stderr);
            
            let userFriendlyError = "An unexpected error occurred while cloning the repository.";
            
            const lowStderr = stderr.toLowerCase();
            if (lowStderr.includes('terminal prompts disabled') || 
                lowStderr.includes('authentication failed') ||
                lowStderr.includes('401') || 
                lowStderr.includes('403') ||
                lowStderr.includes('unauthorized') ||
                lowStderr.includes('forbidden')) {
                userFriendlyError = "Access Denied: This repository is private or you do not have permission. Please provide a Personal Access Token (PAT) in the URL (e.g., https://[TOKEN]@dev.azure.com/...)";
            } else if (lowStderr.includes('not found') || lowStderr.includes('repository not found')) {
                userFriendlyError = "Repository Not Found: Please check the URL and ensure the repository exists.";
            } else {
                userFriendlyError = `Git Error: ${error.message}`;
            }

            return {
                success: false,
                error: userFriendlyError,
                details: stderr
            };
        }
    }
}

module.exports = new RepoService();
