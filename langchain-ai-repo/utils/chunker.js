/**
 * Utility to split large files into overlapping chunks for Vector DB insertion.
 * Splits cleanly on code lines to preserve syntax and structural integrity.
 */
function chunkFiles(files, maxTokens = 800, overlapTokens = 100) {
    const charsPerToken = 4;
    const maxChars = maxTokens * charsPerToken;
    const overlapChars = overlapTokens * charsPerToken;

    const chunks = [];

    for (const file of files) {
        const lines = file.content.split('\n');
        
        let i = 0;
        while (i < lines.length) {
            let currentChunkLines = [];
            let currentChars = 0;
            let startLineNum = i + 1;
            
            // Forward accumulation
            while (i < lines.length) {
                const line = lines[i];
                // Break if adding this line violates max size (unless it's the very first line of the chunk)
                if (currentChars > 0 && currentChars + line.length > maxChars) {
                    break;
                }
                
                currentChunkLines.push(line);
                currentChars += line.length + 1; // +1 for the newline character
                i++;
            }
            
            const chunkContent = currentChunkLines.join('\n');
            if (chunkContent.trim().length > 0) {
                chunks.push({
                    content: chunkContent,
                    metadata: { 
                        filePath: file.path,
                        startLine: startLineNum,
                        endLine: startLineNum + currentChunkLines.length - 1
                    }
                });
            }
            
            // If we haven't reached the end, backtrack `i` to create the sliding window overlap
            if (i < lines.length) {
                let overlapAccumulated = 0;
                let backIndex = i - 1;
                
                while (backIndex >= startLineNum) {
                    overlapAccumulated += lines[backIndex].length + 1;
                    if (overlapAccumulated > overlapChars) {
                        backIndex++; // Step forward so we don't heavily exceed the overlap budget
                        break;
                    }
                    backIndex--;
                }
                
                // Failsafe: Always guarantee forward progression to prevent infinite loops on massive lines
                i = (backIndex <= startLineNum) ? startLineNum + 1 : backIndex;
            }
        }
    }

    return chunks;
}

module.exports = { chunkFiles };
