const path = require('path');
const repoService = require('./repoService');
const repoScanner = require('./repoScannerService');
const ragService = require('./RagService');
const intentParser = require('./intentParserService');
const { retrieveCodeChunks } = require('./retrievalFunction');
const featureExtractor = require('./featureExtractionService');
const transformer = require('./transformationService');
const generator = require('./generationService');
const fileMigrator = require('./fileMigrationService');
const gitService = require('./GitService');
const llmService = require('./LlmService');
const modelService = require('./ModelService');
const remoteRepoService = require('./remoteRepoService');

/**
 * AiAgentController: The Master Orchestrator
 * Ties all modular services into a seamless 10-step autonomous pipeline.
 */
class AiAgentController {
    /**
     * Executes the full autonomous migration flow
     * @param {object} req - { repoUrl, prompt, model }
     */
    async runAgent(req) {
        const { repoUrl, prompt, model: modelInput } = req;
        const model = modelInput || await modelService.getDefaultModel();
        console.log(`\n🤖 [AGENT] Initializing Mission: ${prompt} (Using: ${model})\n`);

        try {
            // 1. Clone Repo
            const cloneResult = await repoService.cloneRepo(repoUrl);
            if (!cloneResult.success && !cloneResult.path) throw new Error(cloneResult.error);
            const repoPath = cloneResult.path;

            // 2. Scan Projects
            const projects = repoScanner.scan(repoPath);
            console.log(`[AGENT] Detected ${Object.keys(projects).length} projects.`);

            // 3. Index Repo
            await ragService.indexRepo(repoPath, 'remote_repo');

            // 4. Parse User Intent
            const intent = await intentParser.parse(prompt, model);
            console.log(`[AGENT] Intent parsed: ${intent.task_type} ${intent.feature} from ${intent.source_project} to ${intent.target_project}`);

            // 5. Retrieve Code from Source Project
            const sourceProject = intent.source_project || Object.keys(projects)[0];
            const chunks = await retrieveCodeChunks(intent.feature, sourceProject, 10);

            // 6. Extract Feature
            const featureMap = await featureExtractor.extractFeature(chunks, model);

            // 7. Transform to Target Stack
            const targetProject = intent.target_project || 'current_workspace';
            const targetStack = (projects[targetProject]?.type) || 'node'; // Default to node if unknown
            const blueprint = await transformer.createPlan(featureMap, targetStack, model);

            // 8. Generate Code
            const generation = await generator.generateCode(blueprint, featureMap, targetStack, model);

            // 9. Apply Changes
            const applyResult = await fileMigrator.applyChanges(generation.files, repoPath);

            // 10. Commit (Optional)
            await gitService.commit(repoPath, `AI Agent: Migrated ${intent.feature}`);

            return {
                success: true,
                intent,
                files: applyResult,
                message: "Mission Accompished. Feature migrated and committed."
            };

        } catch (error) {
            console.error(`\n💥 [AGENT] Mission Failed:`, error.message);
            return {
                success: false,
                error: error.message
            };
        }
    }

    /**
     * Discovery Only: Clones and Scans a repository without migrating
     * @param {object} req - { repoUrl, model }
     */
    async discoverProjects(req) {
        const { repoUrl, model: modelInput } = req;
        const model = modelInput || await modelService.getDefaultModel();
        
        // Detect if this is a profile URL
        const isProfile = repoUrl.includes('github.com/') && !repoUrl.includes('/', repoUrl.indexOf('github.com/') + 11);
        
        try {
            if (isProfile) {
                const repoUrls = await remoteRepoService.listProfileRepositories(repoUrl);
                return {
                    success: true,
                    repoUrl,
                    isProfile: true,
                    type: 'profile-list',
                    projectCount: repoUrls.length,
                    projects: repoUrls.map(url => ({ url, name: path.basename(url, '.git') }))
                };
            }

            // Single Repo: Perform Deep Scan (On-Demand Cloning)
            console.log(`\n🔍 [DEEP SCAN] Repository: ${repoUrl} (Using: ${model})`);
            const cloneResult = await repoService.cloneRepo(repoUrl);
            if (!cloneResult.success && !cloneResult.path) {
                throw new Error(`Failed to clone repository: ${cloneResult.error}`);
            }

            const repoPath = cloneResult.path;
            const scanResult = repoScanner.scan(repoPath);
            const allProjects = {};
            let totalProjectCount = 0;

            for (const [name, meta] of Object.entries(scanResult)) {
                console.log(`[DISCOVERY] Analyzing ${name}...`);
                const features = await this._analyzeProjectFeatures(meta, model);
                const key = `${path.basename(repoUrl, '.git')}/${name}`;
                allProjects[key] = { ...meta, features, sourceUrl: repoUrl };
                totalProjectCount++;
            }

            return {
                success: true,
                repoUrl,
                isProfile: false,
                type: 'deep-scan',
                projectCount: totalProjectCount,
                projects: allProjects
            };
        } catch (error) {
            console.error(`[DISCOVERY] ❌ Discovery Failed:`, error.message);
            return { success: false, error: error.message };
        }
    }

    async _analyzeProjectFeatures(projectMeta, modelInput = null) {
        const model = modelInput || await modelService.getDefaultModel();
        if (!projectMeta.keyFiles || projectMeta.keyFiles.length === 0) {
            return {
                description: `A ${projectMeta.type} project based on its internal file structure.`,
                features: ["General Software Project"]
            };
        }

        const prompt = `You are a Principal Software Architect. Analyze the following project structure:
        Type: ${projectMeta.type} Project
        Files: ${projectMeta.keyFiles.join('\n')}

        Task: Provide a detailed summary of this project.
        Format: Return a JSON object with:
        - "description": A concise 1-sentence HIGH-QUALITY summary (no fluff).
        - "features": An array of 3-5 specific technical features (e.g., "RESTful API", "Firebase Integration").

        OUTPUT JSON:`;

        try {
            const raw = await llmService.ask(prompt);
            let clean = raw.trim();
            const start = clean.indexOf('[');
            const end = clean.lastIndexOf(']');
            if (start !== -1 && end !== -1) {
                clean = clean.substring(start, end + 1);
            }
            return JSON.parse(clean);
        } catch (err) {
            console.warn(`[DISCOVERY] Could not synthesize features for ${projectMeta.path}:`, err.message);
            return {
                description: `A ${projectMeta.type} project based on its internal file structure.`,
                features: ["Architecture Analysis Required"]
            };
        }
    }
}

module.exports = new AiAgentController();
