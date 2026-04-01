const codeParser = require('./CodeParser');

/**
 * Utility to split large files into structural chunks for Vector DB insertion.
 * Now utilizes CodeParser to preserve logical class and function boundaries.
 */
function chunkFiles(files) {
    const chunks = [];

    for (const file of files) {
        // Use the new structural parser for intelligent chunking
        const structuralChunks = codeParser.chunkStructural(file.content, file.path);
        
        // Add project metadata to each chunk
        structuralChunks.forEach(chunk => {
            chunk.metadata.project = file.project;
            chunks.push(chunk);
        });
    }

    return chunks;
}

module.exports = { chunkFiles };
