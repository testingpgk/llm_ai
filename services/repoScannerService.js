const fs = require('fs');
const path = require('path');

/**
 * RepoScannerService: High-fidelity repository project discovery.
 * Identifies sub-projects (Node.js, .NET) within a large repository.
 */
class RepoScannerService {
    /**
     * Scans a repository directory for projects
     * @param {string} rootPath Absolute path to the repository
     * @param {string[]} ignoreDirs Directories to skip
     */
    scan(rootPath, ignoreDirs = ['node_modules', '.git', 'dist', 'bin', 'obj']) {
        console.log(`[RepoScanner] 🔍 Scanning for projects in: ${rootPath}`);
        const projects = {};

        this._recursiveScan(rootPath, rootPath, ignoreDirs, projects);
        
        // Final Sweep: Ensure at least one project entry exists per repo
        if (Object.keys(projects).length === 0) {
            const rootName = path.basename(rootPath);
            projects[rootName] = {
                type: 'general',
                path: rootPath,
                relativePath: '.',
                keyFiles: []
            };
            this._collectFinalKeyFiles(rootPath, projects[rootName], ignoreDirs);
        }

        return projects;
    }

    _collectFinalKeyFiles(currentPath, target, ignoreDirs) {
        if (target.keyFiles.length >= 20) return;
        const items = fs.readdirSync(currentPath, { withFileTypes: true });
        for (const item of items) {
            if (item.isDirectory() && ignoreDirs.includes(item.name)) continue;
            const fullPath = path.join(currentPath, item.name);
            if (item.isFile() && target.keyFiles.length < 20) {
                target.keyFiles.push(path.relative(target.path, fullPath));
            }
            if (item.isDirectory()) {
                this._collectFinalKeyFiles(fullPath, target, ignoreDirs);
            }
        }
    }

    /**
     * Private recursive walker
     */
    _recursiveScan(currentPath, rootPath, ignoreDirs, projects) {
        const items = fs.readdirSync(currentPath, { withFileTypes: true });

        // Find if we are currently inside a project
        let activeProject = null;
        for (const [name, meta] of Object.entries(projects)) {
            if (currentPath.startsWith(meta.path)) {
                activeProject = projects[name];
                break;
            }
        }

        for (const item of items) {
            const fullPath = path.join(currentPath, item.name);
            const relPath = path.relative(rootPath, fullPath);

            if (item.isDirectory() && ignoreDirs.includes(item.name)) {
                continue;
            }

            // 1. Detect Projects
            let detectedProject = null;
            if (item.isFile() && item.name === 'package.json') {
                const projectName = path.basename(currentPath);
                detectedProject = projects[projectName] = {
                    type: 'node',
                    mainLanguage: 'JavaScript/TypeScript',
                    path: currentPath,
                    relativePath: relPath === 'package.json' ? '.' : path.dirname(relPath),
                    keyFiles: []
                };
            }

            if (item.isFile() && item.name.endsWith('.csproj')) {
                const projectName = path.basename(item.name, '.csproj');
                detectedProject = projects[projectName] = {
                    type: 'dotnet',
                    mainLanguage: 'C#',
                    path: currentPath,
                    relativePath: path.dirname(relPath),
                    keyFiles: []
                };
            }

            if (item.isFile() && (item.name === 'requirements.txt' || item.name === 'app.py' || item.name === 'main.py')) {
                const projectName = path.basename(currentPath);
                if (!projects[projectName]) {
                    detectedProject = projects[projectName] = {
                        type: 'python',
                        mainLanguage: 'Python',
                        path: currentPath,
                        relativePath: path.dirname(relPath) === '.' ? '.' : path.dirname(relPath),
                        keyFiles: []
                    };
                }
            }

            if (item.isFile() && item.name === 'index.html') {
                const projectName = path.basename(currentPath);
                if (!projects[projectName]) {
                    detectedProject = projects[projectName] = {
                        type: 'web',
                        path: currentPath,
                        relativePath: path.dirname(relPath) === '.' ? '.' : path.dirname(relPath),
                        keyFiles: []
                    };
                }
            }

            // 2. Collect Key Files for the active or detected project
            const target = detectedProject || activeProject;
            if (target && item.isFile() && target.keyFiles.length < 20) {
                const lowerName = item.name.toLowerCase();
                const isKeyFile = 
                    lowerName.includes('controller') || 
                    lowerName.includes('route') || 
                    lowerName.includes('service') || 
                    lowerName.includes('model') || 
                    lowerName.includes('schema') ||
                    item.name === 'README.md' ||
                    item.name === 'App.js' ||
                    item.name === 'server.js';

                if (isKeyFile) {
                    target.keyFiles.push(path.relative(target.path, fullPath));
                }
            }

            if (item.isDirectory()) {
                this._recursiveScan(fullPath, rootPath, ignoreDirs, projects);
            }
        }
    }
}

module.exports = new RepoScannerService();
