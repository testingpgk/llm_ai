# Infrastructure and Models Documentation

This document includes:

- Current infrastructure and models in use
- Required improvements for stable team usage

---

## A) Current Code, System, and Extension Flow

### 1) Current System Architecture

- **Client**: VS Code extension (`vscode-extension`)
- **Backend API**: Node.js + Express server (`langchain-ai-repo/server.js`)
- **LLM runtime**: Local Ollama server at `http://127.0.0.1:11434`
- **Vector store**: Local Vectra index at `langchain-ai-repo/vector_store_local`
- **Embedding provider**: `@langchain/ollama` via Ollama
- **Transport**:
  - JSON HTTP for standard requests
  - SSE (`/ai/ask-stream`) for streaming responses

### 2) Current Runtime Components

#### Backend (`langchain-ai-repo`)

- **Framework**: Express + CORS
- **Port**: `4000`
- **Key endpoints**:
  - `GET /ai/models` - list available Ollama models and default model
  - `POST /ai/warmup` - warm selected/default model
  - `POST /ai/ask` - non-streamed response
  - `POST /ai/ask-stream` - streamed response
  - `POST /run-agent` - agent execution
  - `GET /ai/indexing-status` - indexing progress
  - `POST /ai/edit-file` - edit generation flow

#### Retrieval and indexing

- Auto-index runs at server startup (`ensureIndexed`)
- Incremental indexing uses MD5 cache in `.rag_cache.json`
- Files are chunked before embedding and indexing
- Storage uses Vectra `LocalIndex` (no external vector DB required)

#### VS Code extension (`vscode-extension`)

- **Default backend URL**: `http://127.0.0.1:4000`
- **Modes**:
  - Ask mode (Q&A)
  - Agent mode (workspace changes)
- **Capabilities**:
  - Model dropdown from backend
  - Mention-based file context (`@path`)
  - Attach open files and folder tree context
  - Structured operation preview/apply/undo

### 3) Current Coding and Extension Flow

1. User sends prompt from VS Code extension (Ask or Agent mode).
2. Extension calls backend at `http://127.0.0.1:4000`.
3. Backend prepares prompt and optional retrieval context.
4. Retrieval flow uses local vector index (`vector_store_local`) when needed.
5. Backend calls Ollama for generation/streaming response.
6. Extension receives response and shows preview/apply/undo actions for edits.

### 4) Models Currently Used

#### LLM models (generation)

- Models are fetched from Ollama tags API: `GET /api/tags`
- Current selection preference order:
  - `llama3:latest`, `llama3`, `mistral`, `gemma`, `qwen`, `phi`
- If requested model is unavailable, alias/fuzzy matching selects the nearest available model

#### Embedding model (RAG)

- **Current model**: `nomic-embed-text`
- **Provider**: Ollama embeddings (`@langchain/ollama`)
- **Endpoint**: `http://127.0.0.1:11434`
- **Optimization**: in-memory LRU cache for query embeddings

#### Model suggestions based on current hardware

- **Current issue**: 8 GB RAM + CPU-only runtime causes model-load delays and timeouts
- **Low-resource model options**:
  - `phi3:mini`
  - `qwen2.5-coder:7b`
  - `deepseek-coder:6.7b`
- **Higher-quality options (after upgrade)**:
  - `llama3.1:8b`
  - `qwen2.5-coder:14b`
- **Embedding recommendation**:
  - Keep `nomic-embed-text` as default unless retrieval quality becomes a blocker

#### IDE and extension approach

- Continue with VS Code + current custom extension for now
- Do not switch tools immediately; stabilize infra first
- After stabilization, evaluate alternatives such as Cursor IDE or Continue

### 5) Dependencies Used for Infra/AI

- `express`, `cors` - API layer
- `@langchain/ollama`, `@langchain/core`, `@langchain/community` - model orchestration
- `vectra` - local vector index
- VS Code extension API + webview frontend

### 6) Current Infra Characteristics

- Local-first deployment (currently single-machine oriented, not optimized for multi-user load)
- No external managed services for core flow
- Persistent artifacts:
  - `vector_store_local`
  - `.rag_cache.json`
- Observability is currently console logging only

### ⚠️ Multi-user limitation

- Current setup is NOT optimized for concurrent users
- All requests share:
  - same CPU
  - same memory
  - same Ollama instance
- No request isolation or queueing
- Under multiple users:
  - model load contention occurs
  - latency increases significantly
  - timeout probability increases


### 7) Current Hardware and Software Baseline


#### Hardware

- CPU-only local runtime
- RAM: 8 GB
- SSD: 225 GB
- Localhost communication between extension, backend, and Ollama


### ⚠️ Multi-user impact on current hardware

- 8 GB RAM + CPU-only is suitable for:
  - ❌ NOT suitable for multi-user
  - ✅ only single-user or very low concurrency

Under multiple users:
- Requests queue implicitly (blocking)
- Model reload/warmup conflicts occur
- System becomes unstable under load

👉 Current setup cannot support team usage reliably

#### Software

- OS: Linux/macOS/Windows (Node + VS Code + Ollama compatible)
- Node.js: 18+ (20 LTS preferred for server deployments)
- Package manager: `npm`
- Core components:
  - VS Code extension host
  - Node.js Express backend
  - Ollama model service
  - Local Vectra index

---

## B) Recommended Upgrades and Best Approach

### 1) Immediate Upgrades (High Priority)

- Add process manager (`pm2` or `systemd`)
- Move runtime configuration to `.env`
- Add structured logs (`pino` or equivalent)
- Add health endpoints (`/health/live`, `/health/ready`)
- Add integration tests for `/ai/models`, `/ai/ask`, `/ai/ask-stream`, indexing

### 2) Stability and Performance Upgrades

- Background queue for heavy indexing tasks
- Concurrency and backpressure controls
- Model warmup strategy and fallback model policy
- Optional Redis cache for multi-user growth
- Configurable chunking and retrieval settings

### 3) Server POC Requirements and Production-Readiness

- Reverse proxy (Nginx/Caddy) for TLS and routing
- API authentication and authorization (JWT/token)
- Rate limiting
- Containerization (Docker + docker-compose)
- CI/CD pipeline (lint/test/build/release)

#### Server POC: Required Details


#### Server sizing for POC (multi-user aware)

- **Minimum shared POC (low concurrency: 3–5 users)**:
  - 8 vCPU, 32 GB RAM, 200 GB NVMe SSD
  - CPU-only inference (limited concurrency, higher latency)

- **Recommended POC (team usage: 5–15 users)**:
  - 12–16 vCPU, 64 GB RAM, 500 GB NVMe SSD
  - Optional GPU: 12–24 GB VRAM for:
    - lower latency
    - better concurrent request handling

- **High concurrency setup (15+ users)**:
  - Dedicated Ollama GPU server (16–24 GB VRAM)
  - Separate backend server
  - Redis/queue layer for request handling


#### Deployment topology

- VS Code extension clients -> HTTPS reverse proxy -> Node backend -> Ollama service
- Keep vector index and cache on persistent volumes

#### Server sizing for POC

- **Minimum shared POC**:
  - 8 vCPU, 32 GB RAM, 200 GB NVMe SSD
  - CPU-only inference (usable for small concurrent usage)
- **Recommended POC**:
  - 12-16 vCPU, 64 GB RAM, 500 GB NVMe SSD
  - Optional GPU: 12-24 GB VRAM for lower latency and better concurrency

#### OS and runtime

- Ubuntu 22.04/24.04 LTS (or equivalent stable Linux)
- Node.js 20 LTS
- Docker Engine + docker-compose
- Ollama version pinned and tested

#### Network and security

- DNS for API endpoint
- TLS certificates (Let's Encrypt or internal CA)
- Firewall rules: only required ports exposed
- JWT/token auth for extension-facing APIs

#### Data and storage

- Persistent volumes for:
  - Ollama model files
  - `vector_store_local`
  - `.rag_cache.json`
  - logs
- Daily backups for vector index, cache, and configuration

#### Operations and reliability

- Auto-restart policy (`pm2`/`systemd`)
- Health checks for backend and Ollama
- Timeout/retry policy aligned with model loading behavior
- Centralized logs and basic alerts for timeout spikes

#### POC acceptance criteria

- Cold-start and warm-response SLAs defined
- Timeout rate under agreed threshold (example: <3%)
- Concurrent usage test completed (example: 10+ active users)
- Recovery drill validated (restart, reindex, restore)

### 4) Observability and Operations

- Metrics: request latency, generation time, model load time, indexing time, error rate
- Tracing: request -> retrieval -> model -> response path
- Centralized logs: Loki/ELK/cloud logging stack
- Alerting: backend crash, timeout spikes, index issues

### 5) Data and Storage Enhancements

- Vector store abstraction for future managed DB migration
- Index versioning and migration support
- Backup retention and restore procedure

### 6) Security Hardening

- Input validation and sanitization
- Strict path safety checks + audit logging
- Secrets management (no credentials in repo)
- Restrictive CORS for non-local deployments

### 7) Hardware and Software Recommendations

#### Hardware recommendations

- **Current issue profile**:
  - 8 GB RAM + CPU-only inference causes swap delays and timeouts
  - 225 GB SSD is generally enough for storage, but RAM/CPU is the bottleneck
- **Minimum stable**:
  - 16 GB RAM
  - 6-core CPU
  - SSD/NVMe with 100 GB+ free space
- **Recommended team**:
  - 32 GB RAM
  - 8+ core CPU
  - NVMe with 200 GB+ free space
- **High-performance option**:
  - Dedicated Ollama host with GPU (12 GB+ VRAM)
  - Optional separate backend host for higher concurrency



#### Hardware recommendations (multi-user aware)

- **Current issue profile**:
  - 8 GB RAM + CPU-only inference causes swap delays and timeouts
  - Not suitable for concurrent usage
  - 225 GB SSD is sufficient for storage

- **Minimum stable (single user / testing)**:
  - 16 GB RAM
  - 6-core CPU

- **Recommended team usage (5–10 users)**:
  - 32 GB RAM
  - 8+ core CPU
  - NVMe with 200 GB+ free space

- **High-performance (multi-user production)**:
  - Dedicated Ollama host with GPU (12–16 GB+ VRAM)
  - Separate backend server
  - Queue system (Redis / worker model)

#### GPU guidance

- Entry GPU path (7B/8B class models): 8-12 GB VRAM
- Better throughput and lower latency: 12-16 GB VRAM


#### Software recommendations

- Process/runtime: `pm2` or `systemd`, Docker + docker-compose
- Networking/security: Nginx/Caddy, JWT/token auth, rate limits, restrictive CORS
- Ops toolchain: `pino`, metrics/tracing stack, CI pipeline
- Config/secrets: `.env` + secrets manager

#### If moving to server: language and approach

- Keep Node.js (Express) backend to avoid migration risk
- Keep JavaScript/TypeScript for maintainability
- Keep Ollama for self-hosted model serving in POC and early rollout
- Keep current RAG flow; add vector-store abstraction for scale
- Continue with current VS Code extension first; compare IDE options later

### 8) Recommended Path to Follow

#### Phase 1 (1-2 weeks)

- `.env` configuration
- Health checks
- Structured logging
- Process manager
- Baseline tests

#### Phase 2 (2-4 weeks)

- Queue-based indexing
- Authentication and rate limiting
- Reverse proxy
- Docker deployment

#### Phase 3 (4+ weeks)

- Metrics and tracing dashboards
- CI/CD hardening
- Optional managed vector backend

### 9) Recommended Baseline for Team Usage

- Backend under process manager
- Ollama host with minimum 16 GB RAM (32 GB for shared team use)
- Health checks + logs + tests
- Reverse proxy with authentication
- Operational playbook (startup, recovery, reindex, restore)

### 10) Review Summary Template

Use this section to summarize current issues and recommended upgrades in one page.

- **Current setup**: CPU-only, 8 GB RAM, 225 GB SSD
- **Current problem**: model startup delays and API timeouts
- **Requested baseline**:
  - Option A: 16 GB RAM, 6-core CPU, 100 GB+ free SSD
  - Option B: 32 GB RAM, 8+ core CPU, 200 GB+ free NVMe
  - Option C: dedicated Ollama host with 12 GB+ VRAM GPU
- **Expected outcome**:
  - Lower timeout rate
  - Faster model warmup and response
  - Stable team usage

### 11) What We Implemented and How It Works

#### What is implemented now

- VS Code extension UI with Ask and Agent modes
- Backend API in Node.js (Express) using REST + SSE streaming
- Local Ollama integration for generation and embeddings
- Local RAG pipeline:
  - repository indexing
  - chunking
  - embeddings
  - vector retrieval from local Vectra index
- File operation flow in extension:
  - preview edits
  - apply edits
  - undo edits

#### End-to-end runtime flow (current)

1. User sends prompt from extension.
2. Extension sends request to backend (`/ai/ask` or `/ai/ask-stream`).
3. Backend prepares context (direct context or retrieval-based context).
4. Backend fetches relevant chunks from vector index when required.
5. Backend calls Ollama model and returns response.
6. Extension renders response and supports apply/undo for agent actions.

#### Why current flow has timeout issues

- Current machine is CPU-only with 8 GB RAM.
- Model loading and swapping causes long startup latency.
- Long load time increases REST/SSE timeout probability.

### 12) API Stack Recommendation (Current vs Upgrade Option)

#### Current API style (in use)

- **Stack**: Node.js + Express REST API + SSE streaming
- **Pros**:
  - Already implemented and integrated with extension
  - Lowest short-term risk
  - Team can improve quickly without full rewrite
- **Cons**:
  - Lower performance under heavy concurrent load on current hardware
  - Requires infra improvements for consistent stability

#### FastAPI option (recommended only if team approves migration)

- **Stack**: Python FastAPI + async endpoints + streaming
- **Potential benefits**:
  - Strong async concurrency model
  - Cleaner typed request/response models
  - Good fit if future ML pipeline expands heavily in Python ecosystem
- **Trade-offs**:
  - Requires migration effort and re-testing with extension
  - New deployment and monitoring stack to maintain
  - Not a quick fix for low-RAM hardware bottleneck by itself

#### Practical recommendation

- **Phase 1**: Keep current Node/Express API, upgrade infra first (RAM/CPU/process/logging/auth).
- **Phase 2**: Measure stability and latency after infra upgrade.
- **Phase 3**: If still needed, run a FastAPI POC in parallel for comparison.
- **Decision rule**:
  - If Node stack meets SLA after infra upgrade, continue current stack.
  - If not, plan controlled FastAPI migration.

### 13) Clear Upgrade Steps

1. Confirm current baseline issue: 8 GB RAM timeout pattern.
2. Approve minimum hardware target: 16 GB RAM, 6-core CPU.
3. Implement immediate platform hardening:
   - process manager
   - `.env` config
   - health checks
   - structured logs
4. Deploy server POC with reverse proxy + auth + backups.
5. Run load test and timeout tracking for real team usage.
6. Move to recommended team target if needed: 32 GB RAM, 8+ cores, NVMe.
7. Consider dedicated Ollama + GPU server for high concurrency.
8. Re-evaluate API framework choice (Node vs FastAPI) based on measured data.


## 🔴 14) Multi-User Scaling Strategy

### Current limitation

- Single Ollama instance handles all requests
- No queue or concurrency control
- Requests compete for:
  - CPU
  - RAM
  - Model access

---

### Required for multi-user stability

#### 1) Request Queue

- Add Redis or in-memory queue
- Control concurrent model calls
- Prevent overload

---

#### 2) Concurrency Control

- Limit active requests per model
- Queue excess requests
- Avoid system crash under load

---

#### 3) Model Warmup Strategy

- Preload frequently used models
- Avoid repeated cold starts

---

#### 4) Horizontal Scaling (IMPORTANT)

Instead of combining machines:

- Run multiple instances:
  - Backend replicas
  - Model servers
- Add load balancer

---

#### 5) Optional Advanced Setup

- Separate:
  - API server
  - Model server
- Add:
  - Redis cache
  - Distributed queue

---

### Final Scaling Approach

❌ Do NOT:
- Combine multiple weak machines into one model

✅ Do:
- Scale horizontally
- Use stronger nodes
- Add queue + load balancing

---
