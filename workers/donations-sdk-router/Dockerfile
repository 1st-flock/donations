# The donations SDK router, as the image Kubernetes runs.
#
# The build bundles the host and the router, with the S3 client, into one ES
# module; the runtime image is distroless Node with nothing else in it.
# Built from this directory: the router is its own package, outside the pnpm
# workspace, as it always was.

ARG BASE_IMAGE_BUILD=public.ecr.aws/docker/library/node:24-alpine

FROM ${BASE_IMAGE_BUILD} AS build
WORKDIR /src
RUN npm install -g pnpm@10
COPY package.json pnpm-lock.yaml ./
RUN CI=true pnpm install --frozen-lockfile --ignore-workspace
COPY tsconfig.json ./
COPY src ./src
# Type checks and tests run in CI's test job, against the same sources.
RUN pnpm run build

FROM gcr.io/distroless/nodejs24-debian12:nonroot
COPY --from=build /src/dist/server.mjs /app/server.mjs
# distroless's nonroot user, by number: the kubelet enforces runAsNonRoot only
# against a numeric user.
USER 65532:65532
EXPOSE 8080
CMD ["/app/server.mjs"]
