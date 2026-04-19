# VulnFix AI 🚀

> **Elite AI-powered GitHub vulnerability auto-fix tool.** Scans repositories for security vulnerabilities, generates precise AI patches using state-of-the-art models (GPT-4o, DeepSeek), validates them with automated safety checks, and creates production-ready Pull Requests.

---

## 🏛️ Architecture

```mermaid
graph TD
    User["User (Next.js Dashboard)"] -- "Trigger Scan/Fix" --> API["Fastify API Server"]
    API -- "Queues Job" --> Redis["BullMQ (Redis)"]
    Redis -- "Processes" --> Worker["Background Workers"]
    
    subgraph "Worker Pipeline"
        Worker -- "Clone & Sandbox" --> Git["GitHub API / Sandbox"]
        Worker -- "Audit & Scan" --> Scanners["npm-audit / Semgrep"]
        Worker -- "Generate Patch" --> AI["AI Engine (GPT-4o / DeepSeek)"]
        Worker -- "Apply & Validate" --> Patch["Triple-Strategy Applier"]
        Worker -- "Push PR" --> Git
    end
    
    API -- "Store Data" --> DB["PostgreSQL (Drizzle ORM)"]
```

## ✨ Features

- **🛡️ Multi-Scanner Engine** — Deep recursive scanning using `npm audit` and `Semgrep` to find vulnerabilities in every corner of your repo.
- **🧠 Multi-Model AI Fix Engine** — Dynamically selects optimal models (GPT-4o, DeepSeek-V3.2) via AgentRouter/OpenRouter for highly accurate patches.
- **⚡ Recursive Scanning** — Automatically detects nested `package.json` files in monorepos and subdirectories.
- **🧪 Triple-Strategy Patch Applier** — Robust 3-tier fallback system:
    1. **Standard Diff**: Clean unified diff application.
    2. **Fuzzy Manual**: Line-by-line fuzzy matching for shifted contexts.
    3. **JSON Injection**: Direct dependency manipulation for `package.json` bumps.
- **✅ Safety-First PRs** — Runs automated `build`, `test`, and `lint` scripts in the sandbox before ever touching your repo.
- **📊 Security Activity Hub** — A comprehensive real-time dashboard for tracking every scan, AI operation, and PR status.
- **🔐 Enterprise-Grade Auth** — Secure GitHub OAuth with encrypted token storage.

## 🛠️ Technology Stack

- **Frontend**: Next.js 15, Tailwind CSS, Shadcn UI, Framer Motion
- **Backend**: Fastify (Node.js 20+), Drizzle ORM
- **Processing**: BullMQ + Redis
- **Database**: PostgreSQL
- **AI**: OpenAI SDK (GPT-4o, DeepSeek-V3.2)
- **Security**: Git Sandboxing, AES-GCM encryption

## 🚀 Quick Start

### Prerequisites

- Node.js 20+
- Docker & Docker Compose
- GitHub OAuth App ([create one here](https://github.com/settings/developers))
- AI API Key (OpenAI, OpenRouter, or AgentRouter)

### 1. Setup Environment

```bash
git clone https://github.com/your-repo/Auto-GH-Vulnerabilities.git
cd Auto-GH-Vulnerabilities
cp .env.example .env
```

Fill in your `.env` with:
- GitHub OAuth Client ID/Secret
- AI API Keys
- Database credentials (if not using local Docker)

### 2. Launch with Docker

```bash
docker-compose up -d --build
```

This will spin up:
- **API Server** (Port 3000)
- **Frontend Dashboard** (Port 3001)
- **Fix/Scan Workers**
- **Redis & PostgreSQL**

### 3. Database Initialization

```bash
npm run db:push
```

## 🔌 API Reference

### Activity & Statistics
| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/activity` | **(NEW)** Global history of recent scans and AI fixes |

### Repositories
| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/repos` | List accessible GitHub repositories |
| POST | `/api/repos/sync` | Sync GitHub repositories to local DB |
| GET | `/api/repos/:id` | Detailed repo view + scan history |

### Security Scans
| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/scans` | Trigger a recursive repo scan |
| GET | `/api/scans/:id` | Get status and vulnerability metrics |
| GET | `/api/scans/:id/vulnerabilities` | Detailed vulnerability report |

### AI Remediation
| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/fixes` | Trigger AI patch generation for a specific CVE |
| POST | `/api/fixes/batch` | remediate all Critical/High vulnerabilities at once |

## 📐 Project Structure

```text
├── frontend/               # Next.js 14 Dashboard
├── src/
│   ├── ai/                 # AI Engines & Patch Logic
│   │   ├── patch-applier.ts # Triple-strategy application logic
│   │   └── patch-generator.ts # Multi-model routing
│   ├── controllers/        # API Routers
│   ├── services/           # Business Logic (Octokit, Sandboxing)
│   ├── scanners/           # Security Scanner integrations
│   ├── workers/            # BullMQ Job Processors
│   └── db/                 # Drizzle Schemas & Migrations
└── docker-compose.yml      # Full infrastructure orchestration
```

## ⚙️ Environment Variables

| Variable | Description |
|----------|-------------|
| `AGENTROUTER_API_KEY` | Recommended for DeepSeek-V3.2 access |
| `OPENROUTER_API_KEY` | Alternative multi-model gateway |
| `ENCRYPTION_KEY` | 32-char key for securing tokens |
| `GITHUB_CALLBACK_URL` | Set to `http://localhost:3000/api/auth/github/callback` |

## ⚖️ License

MIT License. Built for security engineers, by security engineers.
