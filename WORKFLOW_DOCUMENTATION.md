# AI Mirror (Neural Studio) - Technical Workflow & Data Flow Documentation

This document provides a comprehensive, step-by-step technical breakdown of how AI Mirror (Neural Studio) operates, from the initial user request in VS Code to the final interactive UI rendering and file execution.

---

## 1. High-Level Architecture

The system follows a **Tri-Layer Architecture**:

1.  **Frontend (VS Code Extension)**: Handles user interaction, webview logic, and workspace file operations.
2.  **Orchestration Layer (Node.js Server)**: Manages RAG (Retrieval-Augmented Generation), prompt engineering, and LLM streaming via Express.
3.  **Intelligence Layer (Local Ollama LLM)**: Connects to local models (e.g., `llama3`, `gemma`) for better, offline inference.

---

## 3. Data & Prompt Flow (Intent Routing)

The system is designed to handle multiple intent types via a conditional execution flow:

### Prompt Intent Decision Logic:
-   **RAPID-PASS (Greeting)**: If the query is a greeting, it bypasses RAG for an instant response.
-   **FILE MODE**: If context (a specific file) is provided, it uses only that file for the prompt.
-   **REPO MODE**: If no file is specified, it performs a **Hybrid RAG** search across the entire project. This ensures that even for "generic" questions, if there is relevant local code, the AI remains project-aware.
-   **FALLBACK**: If no relevant local code is found, the **LLM Intelligence Layer** uses its internal knowledge to fulfill the request.

For a deep dive into the exact step-by-step logic and if-else flows, please refer to the [WORKFLOW_DOCUMENTATION.md](./WORKFLOW_DOCUMENTATION.md).

---

## 2. Complete Step-by-Step Data Flow

### Step 1: User Input & Trigger
- **Action**: User types a query (e.g., "Add a login form") and selects a mode (**ASK** or **AGENT**) and a **Model** in the sidebar.
- **Data Capture**: `webview.js` captures the text input, the selected `mode`, and the `model`.

### Step 2: Communication to Extension Host
- **Bridge**: `webview.js` uses `vscode.postMessage({ type: 'ask-ai', ... })` to send data to the extension's main thread.
- **Handler**: `extension.js` receives the message and initiates a connection to the backend server.

### Step 3: Backend Request (Server)
- **Transport**: `extension.js` makes a `POST /ai/ask-stream` request to the server (default: `http://localhost:4000`).
- **Initial Response**: The server immediately sends a "Heartbeat" (SSE) saying: `📡 Connection established. Identifying relevant code chunks...`.

### Step 4: Data Extraction (RAG Pipeline)
The server prepares the prompt using a sophisticated **Retrieval-Augmented Generation (RAG)** pipeline:
1.  **Structural Chunking**: `CodeParser.js` scans the repository and breaks files into logical blocks (functions, classes) instead of random lines.
2.  **Vector Storage**: These chunks are stored in a local `Vectra` index (`VectorStoreService.js`) using local embeddings.
3.  **Semantic Retrieval**: `retrievalService.js` performs a "Hybrid Search":
    - **Vector Match**: Finds the top 25 most semantically similar code chunks.
    - **Keyword Reranking**: Boosts scores if the file path or content matches keywords from the user's query.
    - **Deduplication**: Ensures the LLM isn't flooded with redundant code.
4.  **Context Assembly**: The top 5-10 chunks are formatted into a single block of "REPOSITORY CONTEXT".

### Step 5: Prompt Flow & Engineering
- **Template Selection**: `server.js` combines the context with the user's query.
-   **Agent Instruction**: If **AGENT MODE** is active, a specialized system instruction is prepended with **STRICT formatting rules**:
    -   *Surgical Edits*: Use `SEARCH/REPLACE` blocks (Exact matching, no paths in blocks).
    -   *New Files*: Use `CREATE` blocks with full file content.
    -   *Constraint*: No colons in headers (e.g., `<<<<<<< SEARCH`).
- **LLM Selection**: The prompt is passed to `langchainService.js` which connects to **Ollama**.

### Step 6: Streaming Model Response
- **Token Generation**: Ollama generates chunks of text character-by-character.
- **Relay**: `server.js` streams these tokens via **Server-Sent Events (SSE)** back to the extension.
- **UI Update**: `webview.js` receives `ai-chunk` messages and appends them to the chat bubble in real-time.

### Step 7: UI Rendering & Data Extraction (From Response)
- **Parsing**: When the stream ends (`[DONE]`), `webview.js` parses the full response using Regex.
- **Transformation**:
    - **Surgical Patches**: Detects `<<<<<<< SEARCH ... ======= ... >>>>>>> REPLACE` blocks and converts them into interactive buttons (**Apply Patch**).
    - **New Files**: Detects `<<<<<<< CREATE: [path] ... >>>>>>> CREATE` blocks and converts them into **Create & Open** buttons.
    - **Code Blocks**: Standard markdown code blocks are given a **Copy** button.

### 🪄 Surgical Precision Patching (Phase 4.2 Upgrade)
Instead of full-file overwrites, the system uses **Search/Replace Blocks** with highly strict formatting to ensure surgical accuracy.
-   **Strict Format Rules**:
    -   **NO Colons**: Do not use `<<<<<<< SEARCH:`.
    -   **NO File Path**: The SEARCH block must not contain the file path.
    -   **Exact Match**: The SEARCH block must contain exact code snippets from the target file.
    -   **Minimal Search**: Keep SEARCH blocks as short as possible to match only the target code.
-   **Example**:
    ```
    <<<<<<< SEARCH
    [Old Code]
    =======
    [New Code]
    >>>>>>> REPLACE
    ```
-   **Execution**: The extension's `_applySearchReplaceBlocks` helper surgically updates the active editor without disturbing unrelated code.
 saves the changes, and the system shows a "✅ Surgical Patch Applied" notification.

---

## 3. Prompt Intent Routing (Decision Logic)

When a user submits a query, the system follows a strict decision tree to determine whether to perform a context search (RAG) or handle the request instantly.

### Logical Decision Flow (If-Else Steps)

1.  **IF [Query matches a Greeting Pattern]**
    *   **Action**: **RAPID-PASS**.
    *   **Logic**: The system bypasses any database search to save time.
    *   **Example**: "Hi", "Hello", "Good morning".
    *   **Output**: Forward query directly to LLM for a natural response.

2.  **ELSE IF [Specific Code File is Selected/Sent]**
    *   **Action**: **FILE MODE**.
    *   **Logic**: The system ignores the broader repository context and focuses exclusively on the provided code snippet.
    *   **Example**: "Refactor this function" (user has `auth.py` open).
    *   **Output**: Context = `extraContext` (the file's text).

3.  **ELSE IF [General Coding Query / "Give me code for..."]**
    *   **Action**: **REPO MODE (Attempted RAG)**.
    *   **Logic**: The system automatically attempts a **Semantic Search** across the repository to see if there is any relevant local code to assist the model.
    *   **Example**: "Give me python code to login".
    *   **Result**: 
        -   If local search finds `LoginController.py`, it adds it to context.
        -   If NO relevant code is found, the **LLM Intelligence Layer** falls back to its base knowledge to generate the answer.

4.  **ELSE (Full Repository Knowledge Query)**
    *   **Action**: **REPO MODE (RAG Active)**.
    *   **Logic**: Performs full structural retrieval and keyword reranking.
    *   **Output**: Context = Compiled code chunks from the Vector DB.

---

## 4. Visualization: Data Flow Diagram

```mermaid
sequenceDiagram
    participant User as 👤 User (VS Code)
    participant Webview as 🖼️ Webview (UI)
    participant Ext as 🔌 Extension Host
    participant Server as ⚙️ Node.js Server
    participant VectorDB as 🗄️ Vector DB (Vectra)
    participant LLM as 🧠 Ollama (LLM)

    User->>Webview: Type query & click Send
    Webview->>Ext: postMessage('ask-ai')
    Ext->>Server: HTTP POST /ai/ask-stream
    Server->>VectorDB: Semantic Search (Query)
    VectorDB-->>Server: Relevant Code Chunks
    Server->>LLM: Full Prompt (Context + Query)
    LLM-->>Server: Stream Tokens (SSE)
    Server-->>Ext: Stream Tokens (SSE)
    Ext-->>Webview: postMessage('ai-chunk')
    Webview-->>User: Real-time UI rendering
    
    Note over Webview, User: User sees "Apply Patch" button
    User->>Webview: Click "Apply Patch"
    Webview->>Ext: postMessage('apply-edit')
    Ext->>User: Update Editor (VS Code API)
```

---

## 4. Summary of Components

| Component | Responsibility | Relevant Files |
| :--- | :--- | :--- |
| **UI Orchestrator** | Real-time chat & button rendering | `webview.js`, `webview.css` |
| **Extension Host** | VS Code API & Server Bridge | `extension.js` |
| **Prompt Builder** | RAG & Context Management | `server.js`, `retrievalService.js` |
| **Data Extractor** | Structural code parsing & chunking | `CodeParser.js`, `indexingService.js` |
| **Storage Engine** | Local Vector DB management | `VectorStoreService.js` |
| **Token Producer** | Ollama integration | `langchainService.js` |

---

## 5. How Model Responses are Shown in UI

The UI does NOT just show plain text. It performs a **Live Parse**:

1.  **Markdown Support**: Standard markdown is rendered with highlighting.
2.  **Surgical Block Detection**: The UI looks for `SEARCH/REPLACE` delimiters. If found, it collapses the code into a "Proposed Edit" bar with an **Accept** button. This prevents the user from being overwhelmed by large blocks of code.
3.  **File Creation Detection**: The UI identifies `CREATE` blocks and provides a one-click button to generate the file on disk.
4.  **Streaming Feedback**: A "Thinking..." spinner is shown during RAG retrieval, which is replaced by the streaming text as soon as the first token arrives from Ollama.

---

**End of Workflow Documentation**
