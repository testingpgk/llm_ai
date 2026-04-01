const { execSync } = require('child_process');
const path = require('path');
const fs = require('fs');

/**
 * GitService: Handles repository lifecycle and version control.
 */
class GitService {
    /**
     * Internal check to ensure git is installed and reachable
     */
    _checkGit() {
        try {
            execSync('git --version', { stdio: 'ignore' });
        } catch (e) {
            throw new Error("CRITICAL: 'git' is not installed or not in the system PATH. Discovery and Migration features require git. Please install it with 'sudo apt install git'.");
        }
    }

    /**
     * Clones a repository (Remote or Local)
     */
    async clone(url, targetDir) {
        this._checkGit();
        console.log(`[GitService] 🌐 Cloning: ${url} -> ${targetDir}`);
        try {
            fs.mkdirSync(path.dirname(targetDir), { recursive: true });
            execSync(`git clone --depth 1 ${url} "${targetDir}"`, { stdio: 'ignore' });
            return { success: true, path: targetDir };
        } catch (e) {
            console.error(`[GitService] ❌ Clone failed:`, e);
            throw new Error(`Git clone failed: ${e.message}`);
        }
    }

    /**
     * Automated commit of all changes in a directory
     */
    async commit(dir, message = "AI Migration: Feature Ported") {
        this._checkGit();
        console.log(`[GitService] 💾 Committing changes: ${message}`);
        try {
            execSync(`git -C "${dir}" add .`, { stdio: 'ignore' });
            execSync(`git -C "${dir}" commit -m "${message}"`, { stdio: 'ignore' });
            return { success: true };
        } catch (e) {
            console.error(`[GitService] ⚠️ Commit failed (possibly no changes):`, e.message);
            // Return success if nothing to commit to avoid breaking the pipeline
            return { success: false, reason: "Nothing to commit or error: " + e.message };
        }
    }

    /**
     * Initializes a new git repo if it doesn't exist
     */
    async init(dir) {
        this._checkGit();
        if (!fs.existsSync(path.join(dir, '.git'))) {
            execSync(`git -C "${dir}" init`, { stdio: 'ignore' });
        }
    }
}

module.exports = new GitService();
