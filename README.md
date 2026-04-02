# 🌌 AI Mirror: Repository-Aware Agent Platform

AI Mirror is an autonomous, local-first coding assistant designed for deep repository understanding, surgical code patching, and multi-file project generation. 

Built with a high-performance **RAG (Retrieval-Augmented Generation)** pipeline, it allows you to interact with your entire codebase securely using local LLMs.

---

## 🚀 Key Features

- **🧠 Local Intelligence**: Powered by Ollama (llama3) for 100% private code analysis.
- **⚡ Fast Indexing**: Integrated with **Vectra** for ultra-fast, local-only vector search.
- **🏗️ Multi-File Protocol**: Generates, creates, and refactors multiple files in one pass.
- **🛠️ Surgical Edits**: High-precision SEARCH/REPLACE operations that respect your coding style.
- **🔌 VS Code First**: Seamless sidebar extension for a "Cursor-grade" experience.

---

## 🛠️ Prerequisites

Before starting, ensure you have the following installed:

1.  **Node.js** (v18 or higher)
2.  **Ollama** ([Download here](https://ollama.com/))
3.  **Required Local Models**:
    ```bash
    ollama pull llama3:latest
    ollama pull nomic-embed-text
    ```

---

## 🚀 Getting Started

### 1. Installation

Clone the repository and install dependencies in both the root and the AI server directory:

```bash
# Install root dependencies
npm install

# Install AI Server dependencies
cd langchain-ai-repo && npm install
```

### 2. Launching the Platform

The system uses a dual-server architecture for maximum stability:

#### **Step A: Start the AI Sub-Server (Extension Target)**
This server handles the RAG pipeline and LLM streaming for the VS Code extension.
```bash
cd langchain-ai-repo
npm start             # Starts on Port 4000
```

#### **Step B: Start the Master Server (Optional)**
This server provides additional orchestration and background services.
```bash
# In an another terminal (root directory)
npm start             # Starts on Port 3000
```

### 3. Open VS Code
1.  Launch VS Code.
2.  Navigate to the `vscode-extension` folder.
3.  Press `F5` to start the "AI Mirror" extension in a new host (or install the `.vsix`).
4.  Open the **AI Chat** sidebar and start building!

---

## 🐳 Running with Docker (Experimental)

If you prefer a containerized environment, ensure Ollama is accessible from the container:

```bash
# Example Docker run command (assumes a local Dockerfile exists or creates one)
docker build -t ai-mirror .
docker run -p 4000:4000 -e OLLAMA_BASE_URL=http://host.docker.internal:11434 ai-mirror
```

---

## 🏗️ Architecture Summary

| Module | Description |
| :--- | :--- |
| **Indexing Service** | Recursive codebase crawler and chunker. |
| **Retrieval Service** | Hybrid semantic + keyword search via Vectra. |
| **Model Service** | Dynamic Ollama model discovery and aliasing. |
| **Edit Service** | Surgical SEARCH/REPLACE engine for safe code patching. |

---

> [!TIP]
> On machines with **8GB RAM**, ensure you close memory-heavy applications (like Chrome) before running large code generation tasks to speed up Ollama's model swapping.

For advanced configuration, see the [Developer Guidebook](./DEVELOPER_GUIDEBOOK.md).
