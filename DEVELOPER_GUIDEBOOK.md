# 📘 Developer Guidebook: Repository-Aware AI Agent

Welcome to the definitive modular architecture for the cross-project migration AI agent. This system is designed to autonomously analyze, transform, and port features between different projects in a single repository or across different Git repositories.

---

## 🏗️ Architecture: The 5 Core Services

The system is built on a clean, modular backend in Node.js, separated into five high-level services:

### 1. 🛡️ GitService
Responsible for the repository lifecycle.
- **Cloning**: Shallow clones remote/local repositories to a temporary indexed directory.
- **Commiting**: Automatically stages and commits AI-generated changes after verification.

### 2. 🧠 RagService (Memory)
Consolidates indexing, retrieval, and storage.
- **Project-Aware Indexing**: Automatically tags chunks with `project` metadata for isolation.
- **Semantic Retrieval**: Fetches the top-N code chunks relevant to a specific user prompt.

### 3. 🤖 LlmService (Intelligence)
Standardizes communication with the local Ollama LLM.
- **Prompting**: Handles system prompt engineering and context injection.
- **Parsing**: Robustly sanitizes and parses LLM outputs (JSON or Code).

### 4. 📂 FileService (IO)
Manages all workspace and filesystem operations.
- **Batch Writing**: Safely writes multi-file generated payloads to the target directory.
- **Recursive Scanning**: Loads project structures for architectural mapping.

### 5. 🚀 MigrationService (Orchestrator)
The brain of the system, executing the **8-Step Migration Pipeline**.

---

## 🏹 The 8-Step Pipeline

Every migration follow this strict workflow:

1.  **Clone**: Source the remote or local repository code.
2.  **Index**: Perform a project-aware structural scan into the Vector DB.
3.  **Detect**: Identify the tech-stack (e.g., .NET vs Node.js) automatically.
4.  **Understand**: Map the feature architecture using 2-pass discovery.
5.  **Retrieve**: Fetch the exact file implementations for extraction.
6.  **Transform**: Map logic across languages using style-consistent patterns.
7.  **Generate**: Produce full-fidelity code matching target project conventions.
8.  **Commit**: Verify syntax and automatically commit changes to the repo.

---

## 🛠️ API Reference

### `POST /ai/migrate`
Triggers the full 8-step migration.

**Payload**:
```json
{
  "sourceProject": "ProjectA",
  "targetProject": "ProjectC",
  "featureDescription": "Role-based authentication",
  "remoteUrl": "https://github.com/user/repo.git",
  "model": "llama3:8b"
}
```

---

**Status**: Production-Ready Modular Core.
