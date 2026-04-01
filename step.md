Conversations
0% of 15 GB used
Terms · Privacy · Program Policies
Last account activity: 0 minutes ago
Open in 1 other location · Details
Compose:
New Message
	MinimizePop-outClose

# 🚀 Developer Guide: AI Mirror & Platform

This guide explains how to set up and test the **AI Platform** (Backend Server) and the **AI Mirror** (VS Code Extension) on your local machine.

---

## 📋 Prerequisites

Before you begin, ensure you have the following installed:
1.  **Node.js** (v18 or higher)
2.  **VS Code**
3.  **Ollama** (for local AI models)
    -   Download and install from [ollama.com](https://ollama.com/)
    -   Pull the required model:
        ```bash
        ollama pull llama3:8b
        ```

---

## 🛠️ Setup & Running

### 1. Start Chroma DB (Vector Database)
- **Location**: Project Root (`/`)
1.  Install Chroma via pip:
    ```bash
    pip install chromadb
    ```
2.  Start the Chroma server:
    ```bash
    chroma run --path ./chroma_db
    ```
    -   The vector database will run on **http://localhost:8000**.

### 2. Start the AI Server (Backend)
- **Location**: Project Root (`/`)
1.  Install dependencies:
    ```bash
    npm install
    ```
2.  Start the server:
    ```bash
    node server.js
    ```
    -   The server will run on **http://localhost:3000**.

### 3. Orchestrate LangChain Agent (Indexing/QA)
- **Location**: `langchain-ai-repo/` folder
1.  Navigate to the folder:
    ```bash
    cd langchain-ai-repo
    ```
2.  Install dependencies:
    ```bash
    npm install
    ```
3.  **Index the repository**:
    ```bash
    node index.js index
    ```
4.  **Ask a question via LangChain**:
    ```bash
    node index.js ask "How is the authentication implemented?"
    ```

### 4. Launch the VS Code Extension (Frontend IDE)
- **Location**: `vscode-extension/` folder
1.  Open the `vscode-extension` folder in a **new VS Code window**.
2.  Install dependencies:
    ```bash
    npm install
    ```
3.  Press **`F5`** (or go to **Run and Debug** -> **Launch Extension**).
4.  In the new **[Extension Development Host]** window, open the folder you want the AI to analyze.
6.  Look for the **AI Mirror** icon in the Activity Bar (Sidebar).

---

## 🧪 Testing the Integration

### 1. Models & Connectivity
-   Open the sidebar chat.
-   The model dropdown should show **llama3:8b ⚡**.
-   If you see "Could not reach AI Server", ensure `node server.js` is still running.

### 2. Simple "Ask" Mode
-   Switch the toggle to **ASK**.
-   Enter a question like: `"What is this project about?"` or `"Explain model.js"`.
-   The AI should respond based on your local workspace.

### 3. Progressive "Agent" Mode (Orchestration)
-   Switch the toggle to **AGENT**.
-   Try an orchestration command: `"Create a simple index.js file with a hello world express server"`.
-   **Inline Review**:
    -   Click the **Apply** button on the suggested code.
    -   The code will be written **directly into your workspace**.
    -   A VS Code notification will ask: **"Keep changes?"**.
    -   Click **Reject** to test the automatic rollback.

### 4. Auto-Apply (Advanced)
-   Go to VS Code Settings (`Ctrl+,`).
-   Search for `aiMirror.autoApply`.
-   **Check the box**.
-   Try another code creation command. The files will now be created **instantly without confirmation**.

---

## 📦 Troubleshooting
-   **Port 3000 busy**: If `node server.js` fails because the port is in use, kill the existing process or use `npx kill-port 3000`.
-   **Ollama Issues**: Ensure the Ollama app is running in the system tray. If it's your first time, model pulling may take a few minutes.
-   **Extension Host Timed Out**: If VS Code was paused on a debugger line, just restart the extension host (press the green reload icon).









we need the extenssion accept and reject appotion code generste need to work on the mirror like Cursor how it work .

how it read the current work section and directry and need to unders and create the code aand same how cursor if file alred present it update an line of code it's need to show the currect and previce line if acpet need to show reject need to reject stay with oldd chage.

fix it same function as Cursor.