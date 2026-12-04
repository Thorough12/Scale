# Swift web app: static React build served by nginx, which also proxies /api to the API.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --no-audit --no-fund
COPY packages/shared packages/shared
COPY apps/web apps/web
RUN npm run build -w @swift/shared && npm run build -w @swift/web

FROM nginx:1.27-alpine
# The official nginx image fills ${API_UPSTREAM} from the environment at start-up.
ENV API_UPSTREAM=api:4000
COPY deploy/nginx.conf /etc/nginx/templates/default.conf.template
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
EXPOSE 8080
