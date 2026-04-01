# AI Mirror (Neural Studio): "Cursor-Grade" Developer Handover 🚀

This document provides a comprehensive technical overview of the AI Mirror VS Code extension and its specialized RAG (Retrieval-Augmented Generation) backend.

## 1. System Architecture Overview

The system is a distributed AI coding assistant with three primary layers:

### A. VS Code Extension (Frontend)
- **Tech Stack**: Javascript + VS Code Extension API.
- **Key Components**:
    - `extension.js`: Orchestrates VS Code commands and communication with the server.
    - `webview.js`: Handles UI rendering, markdown formatting, and **Streaming SSE consumption**.
- **UX Model**: "Cursor-style" sidebar with real-time token rendering and surgical `SEARCH/REPLACE` patching.

### B. Intelligent AI Server (Backend)
- **Tech Stack**: Node.js + Express.
- **Key Components**:
    - `server.js`: The central orchestrator for all API endpoints.
    - `vectorStoreService.js`: Local Vector DB utilizing `Vectra` for standalone portability.
    - `retrievalService.js`: Hybrid search engine combining semantic vector matching with keyword reranking.
    - `indexingService.js`: Project-aware indexing engine utilizing `CodeParser.js`.

### C. LLM Engine (Local)
- **Platform**: Ollama (Running on `http://localhost:11434`).
- **Required Models**: `llama3:8b` (Agent tasks), `gemma:7b` (Exploratory tasks).
- **Control**: All calls are made with `temperature: 0.1` for maximum code stability and minimal hallucination.

---

## 2. Core Functional Services & Workflows

### 🧬 Structural RAG (Phase 3 Upgrade) 
Located in `utils/CodeParser.js`, this service breaks code into **logical blocks** (functions, classes) instead of arbitrary lines. This ensures the LLM always sees complete context rather than partial code snippets.

### ⚡ Cursor-Grade Streaming (Phase 4 Upgrade)
All chat and agent requests use **Server-Sent Events (SSE)** via `POST /ai/ask-stream`. 
- **Flow**: User Input → Extension Host → Express SSE → Ollama → Real-time Webview Render.
- **Benefit**: Zero-wait UI with character-by-character feedback.

### 🪄 Surgical Precision Patching (Phase 4.2 Upgrade)
Instead of full-file overwrites, the system uses **Search/Replace Blocks** with strict syntax:
- **NO Colons**: Headers must be `<<<<<<< SEARCH` (not `<<<<<<< SEARCH:`).
- **Exact Matches**: The `SEARCH` block must contain exact code from the target file.
- **Minimal SEARCH**: Keep the search portion as short as possible.
- **Example**:
    ```
    <<<<<<< SEARCH
    [Old Code]
    =======
    [New Code]
    >>>>>>> REPLACE
    ```
- **Execution**: The extension's `_applySearchReplaceBlocks` helper surgically updates the active editor without disturbing unrelated code.
- **Verification**: VS Code saves the changes, and the system shows a "✅ Surgical Patch Applied" notification.

---

## 3. Data & Prompt Flow (Intent Logic)

The system manages different user intents (Generic vs. Repo-Specific) using a built-in decision tree in `server.js`:

### Logical Step-by-Step Flow:
1.  **IF [Greeting]**: Bypass RAG for an instant response.
2.  **ELSE IF [Active File Context]**: Use the current file snippet + instruction (bypasses project-wide search).
3.  **ELSE IF [General Query]**: (e.g., *"Write a python script for login"*)
    *   **Action**: Attempt RAG Semantic Search.
    *   **Context**: If relevant local patterns exist, they are injected.
    *   **Fallback**: If no relevant code exists, the **LLM Layer** generates the solution using its internal training data.
4.  **ELSE [Project-specific Query]**: (e.g., *"How do I restart the server?"*)
    *   **Action**: Performs full structural retrieval (classes/functions) and keyword reranking for high-accuracy local context.

For more technical diagrams and full logic trees, see [WORKFLOW_DOCUMENTATION.md](./WORKFLOW_DOCUMENTATION.md).

---

## 4. API Reference Specification

| Endpoint | Method | Purpose | Logic |
| :--- | :--- | :--- | :--- |
| `/ai/ask-stream` | POST | **Primary AI Pipeline** | RAG retrieval + Intent Detection + Streaming Response. |
| `/run-agent` | POST | Autonomous Missions | Triggers 10-step pipeline (Clone -> Index -> Transform). |
| `/ai/edit-file` | POST | File Modification | Provides precision `SEARCH/REPLACE` blocks for a specific file. |
| `/ai/indexing-status` | GET | Real-time Progress | Tracks Vector DB population percentage. |
| `/ai/models` | GET | Model Discovery | Discovers available local Ollama models. |

---

## 5. Setup & Troubleshooting

### Prerequisites
1.  **Ollama**: Must be running locally on port `11434`.
2.  **Model Availability**: Run `ollama pull llama3:8b` and `ollama pull gemma:7b`.
3.  **Port 4000**: Ensure the node server has access to port `4000`.

### Developer Quick Start
```bash
# 1. Start the Backend
cd langchain-ai-repo
npm start

# 2. Launch the Extension
# Open VS Code, press F5 (Run Extension)
```

### Key Troubleshooting Tip:
If the UI shows "No relevant code found," the **RAG Vector DB** might be empty. Check the indexing status in the sidebar or check the server logs for `[STARTUP] Auto-index complete!`.

---

**Handover Note**: This project is now fully optimized for high-performance, low-temperature, project-aware coding tasks. All phases are complete and verified.

