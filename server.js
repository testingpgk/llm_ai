const express = require("express");
const cors = require("cors");

const aiController = require("./controllers/aiController");

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static("public"));

// Routes
app.use("/ai", require("./routes/aiRoutes"));
app.post("/ai/ask", aiController.askAI);
app.post("/ai/analyze-url", aiController.analyzeUrl);
app.post("/ai/code-convert", aiController.codeConvert);
app.get("/ai/models", aiController.getModels);
app.post("/ai/project/root", aiController.updateProjectRoot);
app.post("/ai/edit-code", aiController.editCode);

// Codebase Automation
app.get("/ai/files", aiController.listProjectFiles);
app.get("/ai/file", aiController.readProjectFile);
app.post("/ai/file/save", aiController.writeProjectFile);
app.post("/ai/file/auto-edit", aiController.autoEditFile);

try {
    app.listen(3000, () => {
        console.log("🚀 AI Server running on http://localhost:3000");
    }).on('error', (err) => {
        console.error('Failed to start server:', err.message);
        process.exit(1);
    });
} catch (err) {
    console.error('Critical server error:', err.message);
    process.exit(1);
}