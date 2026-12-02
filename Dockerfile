# Dependencies are cached separately so source edits do not reinstall npm packages.
FROM node:24.22.3-alpine3.24 AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci && chown -R node:node /app

# Local development image. Compose mounts source and a named node_modules volume.
FROM dependencies AS development
ENV NODE_ENV=development
COPY . .
USER node
EXPOSE 5173
HEALTHCHECK --interval=30s --timeout=3s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:5173/').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
CMD ["npm", "run", "dev", "--", "--host", "0.0.0.0"]

# Static production build.
FROM dependencies AS build
ENV NODE_ENV=production
COPY . .
RUN npm run build

# Nginx runs as its unprivileged account and serves only the compiled frontend.
FROM nginx:1.31.8-alpine3.24 AS production
COPY deploy/nginx.conf /etc/nginx/nginx.conf
COPY --from=build /app/dist /usr/share/nginx/html
USER 101:101
EXPOSE 8080 8443
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -q --spider http://127.0.0.1:8080/healthz || exit 1
