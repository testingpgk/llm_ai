/**
 * CodeParser: Structural Intelligent Chunking
 * Replaces random line-based cuts with class and function boundary detection.
 */
class CodeParser {
    /**
     * Chunks code by identifying logical block boundaries (Functions, Classes).
     * Falls back to standard line-count if no structural boundaries are detected.
     */
    chunkStructural(content, filePath, maxLines = 100) {
        if (!content) return [];
        const lines = content.split('\n');
        const chunks = [];
        let currentChunk = [];
        let braceCount = 0;
        let inBlock = false;

        // Optimized boundaries for JS, TS, Java, and Python
        const blockStartRegex = /(?:class|function|async\s+function|public|private|protected|static|@|def)\s+/;

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            const trimmed = line.trim();

            // Detect potential block start
            if (blockStartRegex.test(trimmed) && braceCount === 0) {
                // If we already have a chunk, push it before starting the new structural block
                if (currentChunk.length > 0) {
                    chunks.push(this._finalizeChunk(currentChunk, filePath, i - currentChunk.length, i));
                    currentChunk = [];
                }
                inBlock = true;
            }

            currentChunk.push(line);

            // Track braces to identify block ends
            braceCount += (line.match(/{/g) || []).length;
            braceCount -= (line.match(/}/g) || []).length;

            // If a block ends or the chunk gets too large, finalize it
            if ((inBlock && braceCount <= 0 && currentChunk.length > 20) || currentChunk.length >= maxLines) {
                chunks.push(this._finalizeChunk(currentChunk, filePath, i - currentChunk.length + 1, i + 1));
                currentChunk = [];
                braceCount = 0;
                inBlock = false;
            }
        }

        if (currentChunk.length > 0) {
            chunks.push(this._finalizeChunk(currentChunk, filePath, lines.length - currentChunk.length, lines.length));
        }

        return chunks;
    }

    _finalizeChunk(lines, filePath, startLine, endLine) {
        return {
            content: lines.join('\n'),
            metadata: {
                filePath,
                startLine,
                endLine,
                type: 'structural'
            }
        };
    }
}

module.exports = new CodeParser();
