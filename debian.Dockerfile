# SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception
FROM node:22-bookworm AS builder

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .

# Run full verification (lint, hygiene, typecheck, 100% docs, 100% coverage) and build static bundle
RUN npm run check

# Serve zero-server static bundle using NGINX with explicit application/wasm MIME support
FROM nginx:mainline-bookworm
COPY --from=builder /app/dist /usr/share/nginx/html/

RUN echo 'server { \
    listen 80; \
    server_name localhost; \
    root /usr/share/nginx/html; \
    index index.html index.htm; \
    gzip on; \
    gzip_types application/wasm application/javascript application/json text/css text/plain; \
    location / { \
        try_files $uri $uri/ /index.html; \
    } \
    location ~ \.wasm$ { \
        types { application/wasm wasm; } \
        default_type application/wasm; \
    } \
}' > /etc/nginx/conf.d/default.conf

EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
