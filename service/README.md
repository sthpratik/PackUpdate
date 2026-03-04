# PackUpdate Service

Express.js webhook service for triggering package updates from CI/CD pipelines.

## Features

- REST API endpoints for triggering package updates
- Webhook support for Bitbucket and GitHub
- API key authentication
- Async job processing with status tracking
- Docker and Docker Compose support
- Secrets management via Docker secrets

## Quick Start

### Using Docker Compose

1. Create secrets files:
```bash
mkdir -p secrets
echo "your-api-key" > secrets/api-key.txt
echo "your-bitbucket-token" > secrets/bitbucket-token.txt
```

2. Create `.env` from example:
```bash
cp .env.example .env
# Edit .env with your configuration
```

3. Start the service:
```bash
docker-compose up -d
```

### Local Development

```bash
cd service
npm install
npm run dev
```

## API Endpoints

### Health Check
```
GET /health
GET /health/ready
GET /health/live
```

### Trigger Update (Manual)
```
POST /api/v1/update
Headers:
  X-API-Key: your-api-key
  Content-Type: application/json

Body:
{
  "repository": "WORKSPACE/repo-name",
  "platform": "bitbucket-server",
  "baseBranch": "develop",
  "ticketNo": "JIRA-123",
  "reviewers": ["user1", "user2"],
  "safeMode": true,
  "minorOnly": false,
  "passes": 1,
  "async": true
}
```

### Check Job Status
```
GET /api/v1/status/:jobId
Headers:
  X-API-Key: your-api-key
```

### List All Jobs
```
GET /api/v1/jobs
Headers:
  X-API-Key: your-api-key
```

### Bitbucket Webhook
```
POST /api/v1/webhook/bitbucket
Headers:
  X-API-Key: your-api-key
```

### GitHub Webhook
```
POST /api/v1/webhook/github
Headers:
  X-API-Key: your-api-key
```

## CI/CD Integration Examples

### Jenkins Pipeline
```groovy
pipeline {
    stages {
        stage('Trigger Package Update') {
            steps {
                script {
                    def response = httpRequest(
                        url: 'http://packupdate-service:3000/api/v1/update',
                        httpMode: 'POST',
                        customHeaders: [[name: 'X-API-Key', value: env.PACKUPDATE_API_KEY]],
                        contentType: 'APPLICATION_JSON',
                        requestBody: """
                        {
                            "repository": "${env.GIT_REPO}",
                            "ticketNo": "${env.JIRA_TICKET}",
                            "async": false
                        }
                        """
                    )
                    echo "Response: ${response.content}"
                }
            }
        }
    }
}
```

### GitLab CI
```yaml
trigger-package-update:
  stage: maintenance
  script:
    - |
      curl -X POST "${PACKUPDATE_URL}/api/v1/update" \
        -H "X-API-Key: ${PACKUPDATE_API_KEY}" \
        -H "Content-Type: application/json" \
        -d '{
          "repository": "'${CI_PROJECT_PATH}'",
          "ticketNo": "'${CI_PIPELINE_ID}'",
          "async": true
        }'
  only:
    - schedules
```

### GitHub Actions
```yaml
name: Trigger Package Update
on:
  schedule:
    - cron: '0 2 * * 1'  # Every Monday at 2 AM

jobs:
  update:
    runs-on: ubuntu-latest
    steps:
      - name: Trigger Update
        run: |
          curl -X POST "${{ secrets.PACKUPDATE_URL }}/api/v1/update" \
            -H "X-API-Key: ${{ secrets.PACKUPDATE_API_KEY }}" \
            -H "Content-Type: application/json" \
            -d '{
              "repository": "${{ github.repository }}",
              "platform": "github",
              "async": false
            }'
```

## Environment Variables

| Variable | Description | Default |
|----------|-------------|---------|
| `PORT` | Service port | `3000` |
| `NODE_ENV` | Environment | `production` |
| `LOG_LEVEL` | Log level (debug, info, warn, error) | `info` |
| `DEFAULT_PLATFORM` | Default git platform | `bitbucket-server` |
| `BITBUCKET_ENDPOINT` | Bitbucket server URL | - |
| `BITBUCKET_TOKEN` | Bitbucket access token | - |
| `DEFAULT_BASE_BRANCH` | Default base branch | `develop` |
| `DEFAULT_REVIEWERS` | Default PR reviewers (comma-separated) | - |
| `API_KEY` | API key for authentication | - |
| `API_KEY_FILE` | Path to API key file (Docker secrets) | `/run/secrets/api_key` |

## Security

- API key authentication required for all `/api/v1/*` endpoints
- Supports both `X-API-Key` header and `Bearer` token authentication
- Docker secrets for sensitive configuration
- Non-root user in container
- Health endpoints accessible without authentication
