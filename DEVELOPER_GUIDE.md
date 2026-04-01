# 📘 Neural Studio & AI Platform: Developer Guide

Welcome to the **Neural Studio** ecosystem. This project is a professional-grade, autonomous AI development platform that integrates a VS Code extension with a robust RAG (Retrieval-Augmented Generation) backend.

---

## 🏗️ System Architecture

The platform is split into three main components:

### 1. VS Code Extension (`vscode-extension/`)
- **Role**: The User Interface.
- **Language**: JavaScript / VS Code API.
- **Key Features**: 
    - `SidebarProvider.js`: Manages the Chat Webview.
    - `webview.js`: Handles the glassmorphic chat UI and @mention logic.
    - **Instant Apply**: In `AGENT` mode, AI-generated code is directly injected into the active editor.
- **Configuration**: Communicates with the AI Server via the `aiMirror.serverUrl` setting (default: `http://localhost:4000`).

### 2. RAG Backend (`langchain-ai-repo/`)
- **Role**: The reasoning and indexing engine.
- **Port**: `4000`
- **Tech Stack**: Node.js, LangChain, ChromaDB, Ollama.
- **Key Services**:
    - `indexingService.js`: Recursively scans the repo, computes MD5 hashes for differential indexing, and stores chunks in Chroma.
    - `retrievalService.js`: Performs hybrid semantic search to find the top 3 relevant code chunks for any query.
    - `server.js`: Implements strict logic branching between **FILE Mode** (active editor focus) and **REPO Mode** (RAG focus).

### 3. Orchestrator Server (`server.js` @ root)
- **Role**: General-purpose AI orchestration and file system manipulation.
- **Port**: `3000`
- **Key Services**:
    - `fileSystemService.js`: Direct disk I/O for file creation/deletion.
    - `webScraperService.js`: Extracts content from URLs for analysis.
    - `ollamaService.js`: Low-level wrapper for local LLM inference.

---

## 🚀 Getting Started

### Prerequisites
- **Node.js**: v16+
- **Ollama**: Running locally with your desired model (e.g., `llama3:8b`).
- **ChromaDB**: Running locally (`chroma run`).

### Starting the Environment
1. **Start Backend**: `cd langchain-ai-repo && npm start` (Starts RAG on 4000).
2. **Start Orchestrator**: `npm start` in the root (Starts API on 3000).
3. **Launch Extension**: Press `F5` in VS Code while inside the `vscode-extension` folder.

---

## 🧠 Core Workflows

### 1. Codebase Indexing
The system uses **Intelligent Lazy-indexing**. The database is not populated until the user performs their first "Repo-level" query. Once triggered, it indexes the entire project root but intelligently skips `node_modules`, `.git`, and large binary files.

### 2. Context Injection (The @mention Flow)
When a user mentions a file using `@`, the extension:
1. Intercepts the query.
2. Physically reads the file from disk using `vscode.workspace.fs`.
3. Injects the raw code into the prompt context.
4. Tells the AI: *"Analyze ONLY this file content."*

### 3. "Agent" vs "Ask" Modes
- **ASK Mode**: AI explains code, answers questions, and provides guidance. It is strictly forbidden from generating code for direct application.
- **AGENT Mode**: AI becomes a code editor. It generates raw code strings and triggers the **Instant Apply** flow in VS Code.

---

## 🛠️ Tooling & Utilities

- **Vector DB**: ChromaDB handles all semantic search.
- **Embeddings**: Uses `nomic-embed-text` via Ollama for high-quality code vectorization.
- **Rollbacks**: The extension maintains a `Map` of `originalContent`. If a user clicks "Reject" in the chat, the extension restores the previous state and saves the file automatically.

---

## 🚀 The Unified Migration Pipeline (6 Steps)

For complex cross-project feature porting (e.g., .NET to Node.js), Neural Studio implements a specialized pipeline:

1.  **Understand**: Analyzes the source project hierarchy to identify related files.
2.  **Retrieve**: Fetches the targeted code content using semantic RAG.
3.  **Extract**: Isolates the core logic from boilerplate and framework code.
4.  **Transform**: Maps patterns from the source language (e.g., C#) to target language (e.g., Node.js).
5.  **Generate**: Creates the new source files for the target project.
6.  **Apply**: Automatically creates directories and writes the batch of files to the workspace.

**Trigger**: Use the `/ai/migrate` endpoint or ask the Agent: *"Migrate the Auth system from Project A to Project C."*

---

## 📈 Future Roadmap
1. **Sequential Mapper**: For massive repos, implement a file-by-file architecture analyzer.
2. **Diff View**: Replace full-file replacement with a proper side-by-side diff review.
3. **Agentic Loops**: Allow the AI to run its own tests after applying a fix.
