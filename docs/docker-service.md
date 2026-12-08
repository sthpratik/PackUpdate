# Docker Webhook Service

PackUpdate includes a Docker-based Express.js webhook service that enables triggering package updates from CI/CD pipelines, webhooks, and automated workflows. The image is built on **Node.js 26 LTS** (`node:26-alpine`).

## Overview

The PackUpdate Service is a REST API that wraps the `updatenpmpackages` CLI tool, providing:

- **Webhook endpoints** for CI/CD pipeline integration
- **Async job processing** with status tracking
- **API key authentication** for secure access
- **Docker Compose** deployment with secrets management
- **Platform webhooks** for Bitbucket and GitHub automation

## Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                    CI/CD Pipeline                           │
│                   (Jenkins/GitLab/GitHub)                   │
└─────────────────────────────────────────────────────────────┘
                              │
                              ▼ POST /api/v1/update
┌─────────────────────────────────────────────────────────────┐
│                  PackUpdate Service                         │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐         │
│  │   Express   │──│  API Auth   │──│   Update    │         │
│  │   Server    │  │ Middleware  │  │   Service   │         │
│  └─────────────┘  └─────────────┘  └─────────────┘         │
│                                           │                 │
└───────────────────────────────────────────│─────────────────┘
                                            ▼
                              ┌─────────────────────────┐
                              │  updatenpmpackages CLI  │
                              │    (--automate mode)    │
                              └─────────────────────────┘
                                            │
                              ┌─────────────┴─────────────┐
                              ▼                           ▼
                       Clone Repo                  Create PR
                       Update Packages             Push Changes
```

## Quick Start

### 1. Create Secrets

```bash
mkdir -p secrets

# API key for webhook authentication
echo "your-secure-api-key" > secrets/api-key.txt

# Bitbucket personal access token
echo "your-bitbucket-token" > secrets/bitbucket-token.txt
```

### 2. Configure Environment

```bash
cp .env.example .env
```

Edit `.env` with your configuration:

```bash
# Service Configuration
SERVICE_PORT=3000
NODE_ENV=production
LOG_LEVEL=info

# Git Platform Configuration
DEFAULT_PLATFORM=bitbucket-server
BITBUCKET_ENDPOINT=https://your-bitbucket-server.com
DEFAULT_BASE_BRANCH=develop
DEFAULT_REVIEWERS=reviewer1,reviewer2
```

### 3. Start the Service

**Recommended:** pull the published image from GitHub Container Registry (GHCR). Compose uses `pull_policy: missing`, so Docker pulls only when the image is not already local.

```bash
# Public package (no login needed once the package is public)
docker compose pull
docker compose up -d

# Or one step: pull-if-missing, then start
docker compose up -d
```

Image: `ghcr.io/sthpratik/packupdate:latest`  
Override with `PACKUPDATE_IMAGE` / `PACKUPDATE_PULL_POLICY` in `.env` (see `.env.example`).

**Private GHCR package** (default for new repos until you mark the package public):

```bash
# Create a classic PAT with read:packages (and write:packages if you publish)
echo YOUR_GITHUB_TOKEN | docker login ghcr.io -u YOUR_GITHUB_USERNAME --password-stdin
docker compose up -d
```

**Build locally instead of pulling:**

```bash
docker compose build
docker compose up -d
```

### 4. Verify Health

```bash
curl http://localhost:3000/health
```

Expected response:
```json
{
  "status": "healthy",
  "service": "packupdate-service",
  "timestamp": "2026-03-02T12:00:00.000Z",
  "uptime": 123.456
}
```

## GitHub Container Registry

CI builds and pushes the service image on pushes to `main`, version tags (`v*`), and manual `workflow_dispatch`.

| Item | Value |
|------|--------|
| Workflow | [`.github/workflows/docker-publish.yml`](../.github/workflows/docker-publish.yml) |
| Registry | `ghcr.io` |
| Image | `ghcr.io/sthpratik/packupdate` |
| Tags | `latest` (on `main`), semver (`v1.2.3`), `sha-<short>` |

### Run with `docker` only

```bash
docker pull ghcr.io/sthpratik/packupdate:latest

docker run --rm -p 3000:3000 \
  -e API_KEY=your-api-key \
  -e BITBUCKET_TOKEN=your-token \
  -e DEFAULT_PLATFORM=bitbucket-server \
  -e BITBUCKET_ENDPOINT=https://your-bitbucket-server.com \
  ghcr.io/sthpratik/packupdate:latest
```

### Make the package public (optional)

1. Open https://github.com/sthpratik/PackUpdate/pkgs/container/packupdate  
2. Package settings → Change visibility → Public  

Until then, local machines need `docker login ghcr.io` as shown above.

## API Reference

### Authentication

All `/api/v1/*` endpoints require authentication via one of:

**X-API-Key Header:**
```bash
curl -H "X-API-Key: your-api-key" http://localhost:3000/api/v1/jobs
```

**Bearer Token:**
```bash
curl -H "Authorization: Bearer your-api-key" http://localhost:3000/api/v1/jobs
```

### Health Endpoints (No Auth Required)

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/health` | GET | Full health check with uptime |
| `/health/ready` | GET | Kubernetes readiness probe |
| `/health/live` | GET | Kubernetes liveness probe |

### Update Endpoints

#### Trigger Update

```
POST /api/v1/update
```

**Request Body:**
```json
{
  "repository": "WORKSPACE/repo-name",
  "platform": "bitbucket-server",
  "baseBranch": "develop",
  "featureBranch": "feature/package-updates",
  "ticketNo": "JIRA-123",
  "reviewers": ["user1", "user2"],
  "safeMode": true,
  "minorOnly": false,
  "passes": 1,
  "updateVersion": "minor",
  "async": true
}
```

**Parameters:**

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| `repository` | string | Yes | - | Repository in format `workspace/repo` |
| `platform` | string | No | `bitbucket-server` | Git platform (`bitbucket-server`, `github`, `gitlab`) |
| `baseBranch` | string | No | `develop` | Base branch for feature branch |
| `featureBranch` | string | No | auto-generated | Custom feature branch name |
| `ticketNo` | string | No | - | Ticket number for commit messages |
| `reviewers` | array | No | `[]` | PR reviewers |
| `safeMode` | boolean | No | `true` | Run tests after each update |
| `minorOnly` | boolean | No | `false` | Only update minor versions |
| `passes` | number | No | `1` | Number of update passes |
| `updateVersion` | string | No | - | Version bump (`major`, `minor`, `patch`) |
| `async` | boolean | No | `false` | Run asynchronously |

**Synchronous Response (async: false):**
```json
{
  "jobId": "uuid",
  "status": "completed",
  "repository": "WORKSPACE/repo-name",
  "startedAt": "2026-03-02T12:00:00.000Z",
  "completedAt": "2026-03-02T12:05:00.000Z",
  "updatedPackages": 5,
  "prUrl": "https://bitbucket/projects/WORKSPACE/repos/repo-name/pull-requests/123"
}
```

**Asynchronous Response (async: true):**
```json
{
  "status": "accepted",
  "message": "Update job queued",
  "jobId": "uuid",
  "checkStatusUrl": "/api/v1/status/uuid"
}
```

#### Check Job Status

```
GET /api/v1/status/:jobId
```

**Response:**
```json
{
  "jobId": "uuid",
  "status": "running",
  "repository": "WORKSPACE/repo-name",
  "startedAt": "2026-03-02T12:00:00.000Z"
}
```

**Status Values:**
- `pending` - Job queued, not yet started
- `running` - Job in progress
- `completed` - Job finished successfully
- `failed` - Job failed with error

#### List All Jobs

```
GET /api/v1/jobs
```

**Response:**
```json
{
  "jobs": [
    {
      "jobId": "uuid1",
      "status": "completed",
      "repository": "WORKSPACE/repo1",
      "startedAt": "2026-03-02T12:00:00.000Z",
      "completedAt": "2026-03-02T12:05:00.000Z"
    },
    {
      "jobId": "uuid2",
      "status": "running",
      "repository": "WORKSPACE/repo2",
      "startedAt": "2026-03-02T12:10:00.000Z"
    }
  ]
}
```

### Platform Webhooks

#### Bitbucket Webhook

```
POST /api/v1/webhook/bitbucket
```

Handles Bitbucket Server webhook events:
- `repo:refs_changed` - Push events
- `pr:merged` - Pull request merged

Configure in Bitbucket: Repository Settings → Webhooks → Add webhook

#### GitHub Webhook

```
POST /api/v1/webhook/github
```

Handles GitHub webhook events:
- `push` - Push events
- `pull_request` (action: closed, merged: true) - PR merged

Configure in GitHub: Repository Settings → Webhooks → Add webhook

## CI/CD Integration

### Jenkins Pipeline

```groovy
pipeline {
    agent any
    
    environment {
        PACKUPDATE_URL = 'http://packupdate-service:3000'
        PACKUPDATE_API_KEY = credentials('packupdate-api-key')
    }
    
    stages {
        stage('Trigger Package Update') {
            steps {
                script {
                    def response = httpRequest(
                        url: "${PACKUPDATE_URL}/api/v1/update",
                        httpMode: 'POST',
                        customHeaders: [
                            [name: 'X-API-Key', value: env.PACKUPDATE_API_KEY],
                            [name: 'Content-Type', value: 'application/json']
                        ],
                        requestBody: """
                        {
                            "repository": "${env.GIT_REPO}",
                            "ticketNo": "${env.JIRA_TICKET}",
                            "safeMode": true,
                            "async": false
                        }
                        """
                    )
                    
                    def result = readJSON text: response.content
                    echo "Updated ${result.updatedPackages} packages"
                    echo "PR URL: ${result.prUrl}"
                }
            }
        }
    }
}
```

### GitLab CI

```yaml
variables:
  PACKUPDATE_URL: "http://packupdate-service:3000"

trigger-package-update:
  stage: maintenance
  image: curlimages/curl:latest
  script:
    - |
      RESPONSE=$(curl -s -X POST "${PACKUPDATE_URL}/api/v1/update" \
        -H "X-API-Key: ${PACKUPDATE_API_KEY}" \
        -H "Content-Type: application/json" \
        -d '{
          "repository": "'${CI_PROJECT_PATH}'",
          "ticketNo": "CI-'${CI_PIPELINE_ID}'",
          "safeMode": true,
          "async": false
        }')
      
      echo "Response: ${RESPONSE}"
      
      # Extract PR URL
      PR_URL=$(echo $RESPONSE | jq -r '.prUrl // empty')
      if [ -n "$PR_URL" ]; then
        echo "Pull Request: ${PR_URL}"
      fi
  rules:
    - if: $CI_PIPELINE_SOURCE == "schedule"
    - if: $CI_COMMIT_BRANCH == "develop" && $TRIGGER_UPDATE == "true"
```

### GitHub Actions

```yaml
name: Package Update

on:
  schedule:
    - cron: '0 2 * * 1'  # Every Monday at 2 AM
  workflow_dispatch:
    inputs:
      repository:
        description: 'Repository to update'
        required: true
        default: 'org/repo'

jobs:
  trigger-update:
    runs-on: ubuntu-latest
    steps:
      - name: Trigger Package Update
        id: update
        run: |
          RESPONSE=$(curl -s -X POST "${{ secrets.PACKUPDATE_URL }}/api/v1/update" \
            -H "X-API-Key: ${{ secrets.PACKUPDATE_API_KEY }}" \
            -H "Content-Type: application/json" \
            -d '{
              "repository": "${{ github.event.inputs.repository || github.repository }}",
              "platform": "github",
              "safeMode": true,
              "async": false
            }')
          
          echo "response=${RESPONSE}" >> $GITHUB_OUTPUT
          
          STATUS=$(echo $RESPONSE | jq -r '.status')
          if [ "$STATUS" != "completed" ]; then
            echo "Update failed: $RESPONSE"
            exit 1
          fi
          
      - name: Report Results
        run: |
          echo "Updated packages: $(echo '${{ steps.update.outputs.response }}' | jq -r '.updatedPackages')"
          echo "PR URL: $(echo '${{ steps.update.outputs.response }}' | jq -r '.prUrl')"
```

### Bash Script

```bash
#!/bin/bash

PACKUPDATE_URL="${PACKUPDATE_URL:-http://localhost:3000}"
API_KEY="${PACKUPDATE_API_KEY}"

# Trigger synchronous update
trigger_update() {
    local repo=$1
    local ticket=$2
    
    curl -s -X POST "${PACKUPDATE_URL}/api/v1/update" \
        -H "X-API-Key: ${API_KEY}" \
        -H "Content-Type: application/json" \
        -d "{
            \"repository\": \"${repo}\",
            \"ticketNo\": \"${ticket}\",
            \"safeMode\": true,
            \"async\": false
        }"
}

# Trigger async update and poll for completion
trigger_async_update() {
    local repo=$1
    
    # Start async job
    RESPONSE=$(curl -s -X POST "${PACKUPDATE_URL}/api/v1/update" \
        -H "X-API-Key: ${API_KEY}" \
        -H "Content-Type: application/json" \
        -d "{
            \"repository\": \"${repo}\",
            \"async\": true
        }")
    
    JOB_ID=$(echo $RESPONSE | jq -r '.jobId')
    echo "Job started: ${JOB_ID}"
    
    # Poll for completion
    while true; do
        STATUS_RESPONSE=$(curl -s "${PACKUPDATE_URL}/api/v1/status/${JOB_ID}" \
            -H "X-API-Key: ${API_KEY}")
        
        STATUS=$(echo $STATUS_RESPONSE | jq -r '.status')
        echo "Status: ${STATUS}"
        
        if [ "$STATUS" = "completed" ] || [ "$STATUS" = "failed" ]; then
            echo $STATUS_RESPONSE | jq .
            break
        fi
        
        sleep 10
    done
}

# Example usage
trigger_update "WORKSPACE/my-repo" "JIRA-123"
```

## Docker Configuration

### Environment Variables

| Variable | Description | Default |
|----------|-------------|---------|
| `PORT` | Service port | `3000` |
| `NODE_ENV` | Environment mode | `production` |
| `LOG_LEVEL` | Log verbosity (`debug`, `info`, `warn`, `error`) | `info` |
| `DEFAULT_PLATFORM` | Default git platform | `bitbucket-server` |
| `BITBUCKET_ENDPOINT` | Bitbucket server URL | - |
| `BITBUCKET_TOKEN` | Bitbucket access token (use secrets instead) | - |
| `DEFAULT_BASE_BRANCH` | Default base branch | `develop` |
| `DEFAULT_REVIEWERS` | Default PR reviewers (comma-separated) | - |
| `API_KEY` | API key (use secrets instead) | - |
| `API_KEY_FILE` | Path to API key secret file | `/run/secrets/api_key` |
| `BITBUCKET_TOKEN_FILE` | Path to token secret file | `/run/secrets/bitbucket_token` |

### Docker Compose Configuration

```yaml
services:
  packupdate:
    image: ghcr.io/sthpratik/packupdate:latest
    pull_policy: missing
    build:
      context: .
      dockerfile: Dockerfile
    container_name: packupdate-service
    restart: unless-stopped
    ports:
      - "${SERVICE_PORT:-3000}:3000"
    environment:
      - NODE_ENV=${NODE_ENV:-production}
      - DEFAULT_PLATFORM=${DEFAULT_PLATFORM:-bitbucket-server}
      - BITBUCKET_ENDPOINT=${BITBUCKET_ENDPOINT}
      - DEFAULT_BASE_BRANCH=${DEFAULT_BASE_BRANCH:-develop}
      - API_KEY_FILE=/run/secrets/api_key
    secrets:
      - api_key
      - bitbucket_token
    volumes:
      - ${SSH_KEY_PATH:-./secrets/ssh}:/home/packupdate/.ssh:ro
      - packupdate-workspace:/tmp/packupdate-workspace
    healthcheck:
      test: ["CMD", "wget", "--spider", "http://localhost:3000/health"]
      interval: 30s
      timeout: 10s
      retries: 3

secrets:
  api_key:
    file: ${API_KEY_FILE:-./secrets/api-key.txt}
  bitbucket_token:
    file: ${BITBUCKET_TOKEN_FILE:-./secrets/bitbucket-token.txt}

volumes:
  packupdate-workspace:
```

### SSH Key Configuration

For Git operations, mount your SSH keys:

```bash
# Create SSH directory for the service
mkdir -p secrets/ssh

# Copy your SSH keys
cp ~/.ssh/id_rsa secrets/ssh/
cp ~/.ssh/id_rsa.pub secrets/ssh/

# Set proper permissions
chmod 600 secrets/ssh/id_rsa
chmod 644 secrets/ssh/id_rsa.pub
```

Update `.env`:
```bash
SSH_KEY_PATH=./secrets/ssh
```

## Security Best Practices

### API Key Management

1. **Generate strong API keys:**
   ```bash
   openssl rand -hex 32 > secrets/api-key.txt
   ```

2. **Rotate keys regularly** (monthly recommended)

3. **Use different keys** for different environments

4. **Never commit secrets** to version control

### Network Security

1. **Run behind a reverse proxy** (nginx, traefik) with TLS

2. **Restrict network access** to trusted CI/CD systems

3. **Use Docker networks** to isolate the service

### Container Security

1. **Non-root user**: Service runs as `packupdate` user (UID 1001)

2. **Read-only secrets**: Mounted as read-only volumes

3. **Resource limits**: Configure CPU/memory limits in compose

## Troubleshooting

### Service Won't Start

```bash
# Check logs
docker-compose logs packupdate

# Check container status
docker-compose ps

# Verify secrets exist
ls -la secrets/
```

### Authentication Failures

```bash
# Test API key
curl -v -H "X-API-Key: $(cat secrets/api-key.txt)" \
  http://localhost:3000/api/v1/jobs

# Check secret file content
cat secrets/api-key.txt | xxd  # Check for hidden characters
```

### Git Clone Failures

```bash
# Test SSH connection from container
docker-compose exec packupdate ssh -T git@your-bitbucket-server.com

# Check SSH key permissions
docker-compose exec packupdate ls -la /home/packupdate/.ssh/
```

### Update Job Failures

```bash
# Get job details
curl -H "X-API-Key: your-key" \
  http://localhost:3000/api/v1/status/job-id

# Check service logs during update
docker-compose logs -f packupdate
```

## Monitoring

### Health Checks

The service exposes Kubernetes-compatible health endpoints:

```yaml
# Kubernetes deployment
livenessProbe:
  httpGet:
    path: /health/live
    port: 3000
  initialDelaySeconds: 10
  periodSeconds: 30

readinessProbe:
  httpGet:
    path: /health/ready
    port: 3000
  initialDelaySeconds: 5
  periodSeconds: 10
```

### Logging

Logs are in JSON format for easy parsing:

```json
{"level":"info","timestamp":"2026-03-02T12:00:00.000Z","message":"Update request received for WORKSPACE/repo"}
```

Configure log aggregation with your preferred tool (ELK, Loki, CloudWatch).

### Metrics

Monitor these key indicators:

- Job completion rate
- Average job duration
- Failed job count
- API response times

## Related Documentation

- [Git Automation](automation.md) - CLI automation features
- [Node.js Package](nodejs.md) - Core package documentation
- [Local Development](local-development.md) - Development setup
