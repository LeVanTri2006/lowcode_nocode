FROM mcr.microsoft.com/playwright:v1.55.0-noble
WORKDIR /app
COPY app/package*.json ./
RUN npm ci --ignore-scripts && npm install --no-save --ignore-scripts playwright@1.55.0 && npm cache clean --force
COPY app .
RUN npx --no-install prisma generate && npm run build && ln -s /app /backend
WORKDIR /ui
COPY ui/package*.json ./
RUN npm ci --ignore-scripts && npm install --no-save --ignore-scripts @rolldown/binding-linux-x64-gnu@1.2.13 && npm cache clean --force
COPY ui .
RUN npm run build
WORKDIR /app
COPY workflows workflows
COPY *.cjs ./
# The host runner uses umask 077. Only the packaged code needs to be
# traversable by the import and gateway UIDs. No runtime mounts exist here.
RUN chmod 755 /app && chmod -R a+rX /app/scripts /app/workflows && chmod 644 /app/*.cjs
USER 1000:1000
RUN node -e "require('./scripts/build-ai-v2-workflows.cjs'); require('./gateway.cjs'); require('fs').readdirSync('workflows')"
USER root
