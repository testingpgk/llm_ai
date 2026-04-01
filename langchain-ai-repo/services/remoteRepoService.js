const { execSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const axios = require('axios');
const cheerio = require('cheerio');
const indexingService = require('./indexingService');

class RemoteRepoService {
    constructor() {
        this.baseDir = path.join(process.cwd(), 'tmp', 'remote_repos');
        if (!fs.existsSync(this.baseDir)) {
            fs.mkdirSync(this.baseDir, { recursive: true });
        }
    }

    /**
     * Clones a remote repository and indexes it temporarily
     */
    async importRemoteRepo(repoUrl) {
        const repoName = repoUrl.split('/').pop().replace('.git', '');
        const targetDir = path.join(this.baseDir, repoName + '_' + Date.now());

        console.log(`[RemoteRepoService] 🌐 Cloning remote repo: ${repoUrl} into ${targetDir}`);
        
        try {
            // Shallow clone for speed
            execSync(`git clone --depth 1 ${repoUrl} "${targetDir}"`, { stdio: 'ignore' });
            
            console.log(`[RemoteRepoService] 🔍 Indexing remote repo: ${repoName}...`);
            // Trigger indexing on the cloned directory
            await indexingService.indexDirectory(targetDir, repoName);

            return {
                success: true,
                repoName,
                localPath: targetDir
            };
        } catch (error) {
            console.error(`[RemoteRepoService] ❌ Failed to import remote repo:`, error);
            return { success: false, error: error.message };
        }
    }

    /**
     * Lists all repository URLs for a given GitHub profile
     * @param {string} profileUrl - e.g. https://github.com/Abhijit2505
     */
    async listProfileRepositories(profileUrl) {
        try {
            // Normalize URL to the repositories tab
            let repoTabUrl = profileUrl.split('?')[0].replace(/\/$/, '') + '?tab=repositories';
            
            console.log(`[RemoteRepoService] 🕵️ Scraping GitHub Profile: ${repoTabUrl}`);
            const { data } = await axios.get(repoTabUrl, {
                headers: { 
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
                    'Accept-Language': 'en-US,en;q=0.9'
                }
            });
            const $ = cheerio.load(data);
            const repos = [];

            // Robust selector: Try multiple common patterns
            const selectors = [
                'a[itemprop="name codeRepository"]',
                'h3 a[href*="/"]',
                '[data-hovercard-type="repository"]'
            ];

            selectors.forEach(selector => {
                if (repos.length > 0) return;
                $(selector).each((i, el) => {
                    const href = $(el).attr('href');
                    if (href && href.split('/').length === 3) { // /user/repo
                        const fullUrl = `https://github.com${href.startsWith('/') ? '' : '/'}${href}.git`;
                        if (!repos.includes(fullUrl)) repos.push(fullUrl);
                    }
                });
            });

            console.log(`[RemoteRepoService] ✅ Detected ${repos.length} repositories from profile.`);
            return repos.slice(0, 50); // Limit to 50 for performance
        } catch (error) {
            console.error(`[RemoteRepoService] ❌ Profile scraping failed:`, error.message);
            return [];
        }
    }

    /**
     * Cleans up a temporarily cloned repository
     */
    async cleanup(localPath) {
        try {
            if (fs.existsSync(localPath)) {
                fs.rmSync(localPath, { recursive: true, force: true });
                console.log(`[RemoteRepoService] 🧹 Cleaned up: ${localPath}`);
            }
        } catch (e) {
            console.error(`[RemoteRepoService] ⚠️ Cleanup failed:`, e);
        }
    }
}

module.exports = new RemoteRepoService();
