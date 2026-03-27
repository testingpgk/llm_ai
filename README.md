# AI Platform - Team Setup Guide

This guide will help your organization set up and use the AI Platform.

## 1. Prerequisites
- **Node.js**: Install the latest LTS version from [nodejs.org](https://nodejs.org/).
- **Ollama**: Download and install Ollama from [ollama.com](https://ollama.com/).
- **Models**: After installing Ollama, pull the default model by running:
  ```bash
  ollama pull deepseek-coder
  ```

## 2. Local Installation
1. Clone the repository to your machine.
2. In the project root, install dependencies:
   ```bash
   npm install
   ```
3. Start the AI Server:
   ```bash
   npm start
   ```
4. Open your browser to `http://localhost:3000`.

### AI IDE (VS Code Extension)
For a native experience, use our **VS Code Extension**:
1.  Open VS Code.
2.  Go to the Extensions view (`Ctrl+Shift+X`).
3.  Click the `...` menu and select **Install from VSIX**.
4.  Navigate to `ai-platform/vscode-extension` (Package it using `vsce package` if available, or just use the source during development).
5.  Look for the **Robot Icon** in your Activity Bar!

**Note**: The extension requires the AI Server (`node server.js`) to be running on `http://localhost:3000` to process AI requests.

## 3. Team Network Access
To allow other developers in your organization to access your hosted instance:
1. Find your machine's local IP address (e.g., `192.168.1.50`).
2. Ensure your firewall allows incoming traffic on port `3000`.
3. Other developers can then access the platform at: `http://192.168.1.50:3000`.

## 4. Key Features
- **File Explorer**: Browse and open files from the local directory.
- **Monaco Editor**: High-performance code editor with syntax highlighting.
- **AI Chat**: Interact with Ollama for code help and analysis.
- **Auto-Edit**: Give natural language instructions to automatically rewrite files.
- **URL Analysis**: Analyze website content directly via the link icon.
