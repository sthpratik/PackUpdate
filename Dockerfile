# PackUpdate Service Dockerfile
# Uses Node.js 26 LTS (Lithium) to match local development
FROM node:26-alpine AS builder

WORKDIR /app

# Install git for repository operations
RUN apk add --no-cache git openssh-client

# Copy the node package source
COPY node/package*.json ./node/
COPY node/.npmrc ./node/
COPY node/src ./node/src/
COPY node/tsconfig.json ./node/

# Build the node package
WORKDIR /app/node
RUN npm ci && npm run build

# Copy the service source
WORKDIR /app
COPY service/package*.json ./service/
COPY service/.npmrc ./service/
COPY service/src ./service/src/
COPY service/public ./service/public/
COPY service/tsconfig.json ./service/

# Build the service
WORKDIR /app/service
RUN npm ci && npm run build

# Production image
FROM node:26-alpine

WORKDIR /app

# Install runtime dependencies and build tools for native modules
RUN apk add --no-cache git openssh-client bash curl python3 make g++ pkgconfig cairo-dev pango-dev libjpeg-turbo-dev giflib-dev

# Copy built node package
COPY --from=builder /app/node/dist ./node/dist/
COPY --from=builder /app/node/package*.json ./node/
COPY --from=builder /app/node/node_modules ./node/node_modules/

# Copy built service
COPY --from=builder /app/service/dist ./service/dist/
COPY --from=builder /app/service/public ./service/public/
COPY --from=builder /app/service/package*.json ./service/
COPY --from=builder /app/service/node_modules ./service/node_modules/

# Set working directory to service
WORKDIR /app/service

# Create non-root user for security
RUN addgroup -g 1001 -S packupdate && \
    adduser -u 1001 -S packupdate -G packupdate && \
    mkdir -p /home/packupdate/.ssh && \
    mkdir -p /tmp/packupdate-workspace && \
    chown -R packupdate:packupdate /app /home/packupdate /tmp/packupdate-workspace

# Setup SSH known hosts for common git providers
RUN mkdir -p /etc/ssh && \
    ssh-keyscan github.com >> /etc/ssh/ssh_known_hosts 2>/dev/null && \
    ssh-keyscan gitlab.com >> /etc/ssh/ssh_known_hosts 2>/dev/null && \
    ssh-keyscan bitbucket.org >> /etc/ssh/ssh_known_hosts 2>/dev/null

USER packupdate

# Configure git for automation (must be done as packupdate user)
RUN git config --global user.email "packupdate@service" && \
    git config --global user.name "PackUpdate Service"

# Environment variables
ENV NODE_ENV=production
ENV PORT=3000

EXPOSE 3000

# Health check
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://localhost:3000/health || exit 1

  # Load in and configure entrypoint
COPY docker-entrypoint.sh /usr/local/bin/

ENTRYPOINT ["docker-entrypoint.sh" ]    


CMD ["node", "dist/index.js"]
