# 🌌 Neural Studio AI Platform: Modular Migration Agent

Neural Studio is an autonomous, repository-aware AI platform built to manage complex code migrations and architectural porting within enterprise repositories.

## 🚀 Key Innovation: The 8-Step Unified Pipeline

Unlike simple code assistants, Neural Studio executes an automated, 8-step migration engine that ensures logic consistency and syntax validity:

1.  **🌐 Remote Clone**: Pulls features from any Git/Azure repository.
2.  **🧠 Semantic Index**: Project-aware indexing using Vector Embeddings (RAG).
3.  **🏹 Stack Detect**: Automatically identifies programming languages and frameworks.
4.  **🗺️ Structural Mapping**: Maps component relationships before extraction.
5.  **🧪 Logic Extract**: Isolates core business logic into structured specifications.
6.  **🔄 Transform**: Maps logic across languages (e.g., .NET to Node.js / Python to Go).
7.  **🏎️ Multi-File Generate**: Produces high-fidelity code matching target project styles.
8.  **💾 Auto-Verify & Commit**: Runs syntax checks and automatically commits to Git.

## 🏗️ Modular Services

The backend is organized into five specialized modules:
- **GitService**: Repo lifecycle (Clone/Commit).
- **RagService**: Memory and Search (Indexing/Retrieval).
- **LlmService**: Local Intelligence (Ollama abstraction).
- **FileService**: Workspace Operations (IO).
- **MigrationService**: Pipeline Orchestration.

## 🛠️ Getting Started

1.  **Start Services**:
    ```bash
    chroma run
    cd langchain-ai-repo && npm start
    ```
2.  **Open VS Code**: Launch the VS Code sidebar extension.
3.  **Migrate**: Paste a Git URL or project folder name and prompt:
    *"Implement the auth system from Project A in Project C."*

---

For technical details, see the [Developer Guidebook](./DEVELOPER_GUIDEBOOK.md).
