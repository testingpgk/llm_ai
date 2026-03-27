const http = require('http');

class AIService {
    async generateCodeUpdate(code, instruction, timeoutMs = 60000) {
        return new Promise((resolve, reject) => {
            const prompt = `You are an expert, senior software engineer. Your task is to modify the provided code according to the instructions.

Instruction:
${instruction}

Code:
${code}

Rules to follow STRICTLY:
1. Return ONLY the updated code.
2. Absolutely no markdown blocks (do not wrap in \`\`\` or \`\`\`javascript).
3. Do not include any human explanations, hellos, or footers.
4. Maintain the original formatting, indentation, and structure unless directly requested to change it.
5. The output must be valid code that can be immediately saved and executed.`;

            const payload = JSON.stringify({
                model: 'llama3:8b', // Adjust this model if needed
                prompt: prompt,
                stream: false
            });

            const options = {
                hostname: '127.0.0.1',
                port: 11434,
                path: '/api/generate',
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Content-Length': Buffer.byteLength(payload)
                },
                timeout: timeoutMs
            };

            const req = http.request(options, (res) => {
                let data = '';
                res.on('data', chunk => data += chunk);
                res.on('end', () => {
                    try {
                        const parsed = JSON.parse(data);
                        if (!parsed.response) {
                            return reject(new Error("AI returned empty or invalid response form"));
                        }
                        
                        let result = parsed.response.trim();
                        // Clean up unexpected markdown wrappers just in case
                        if (result.startsWith('\`\`\`')) {
                            const lines = result.split('\n');
                            if (lines.length > 1) {
                                lines.shift();
                                if (lines[lines.length - 1] && lines[lines.length - 1].startsWith('\`\`\`')) lines.pop();
                                result = lines.join('\n');
                            }
                        }
                        resolve(result);
                    } catch (e) {
                        reject(new Error("Failed to parse AI response: " + e.message));
                    }
                });
            });

            req.on('error', (err) => reject(new Error(`AI Request failed: ${err.message}`)));
            req.on('timeout', () => {
                req.destroy();
                reject(new Error(`AI operation timed out after ${timeoutMs}ms`));
            });

            req.write(payload);
            req.end();
        });
    }
}

module.exports = new AIService();
