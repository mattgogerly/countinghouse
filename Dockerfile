FROM node:24-bookworm

# git: the data repository's auto-commits and the commit /api/health names.
# poppler-utils: PDF pages for models that do not read PDFs natively.
# Antigravity CLI (agy) and Claude Code (claude): the research-capable CLIs.
RUN apt-get update \
 && apt-get install -y --no-install-recommends git ca-certificates curl poppler-utils \
 && rm -rf /var/lib/apt/lists/* \
 && curl -fsSL https://antigravity.google/cli/install.sh | bash \
 && ln -sf /root/.local/bin/agy /usr/local/bin/agy \
 && curl -fsSL https://claude.ai/install.sh | bash \
 && ln -sf /root/.local/bin/claude /usr/local/bin/claude

WORKDIR /app
COPY . .
RUN npm ci --include=dev --no-audit --no-fund \
 && npm run build \
 && git config --global user.name "Counting House" \
 && git config --global --add safe.directory /app \
 && git config --global --add safe.directory /finance \
 && chmod +x /app/docker-entrypoint.sh

ENV NODE_ENV=production
EXPOSE 4750
ENTRYPOINT ["/app/docker-entrypoint.sh"]
CMD ["npm", "run", "serve"]
