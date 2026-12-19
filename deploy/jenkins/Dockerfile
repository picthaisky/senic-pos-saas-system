# The images Jenkins runs this repository's checks in. deploy/jenkins/in-container.sh builds a
# stage of this file when the host does not have it, from this file alone (no other file is sent
# to Docker). Node 24 and .NET 10 as in .github/workflows/ci.yml. There is no Docker inside: the
# CLI is there for `docker compose config`, which asks no Docker anything.
FROM docker:28-cli AS docker

# "tools": Node, git, and the docker CLI with its compose and buildx plugins.
FROM node:24-bookworm-slim AS tools
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates git \
    && rm -rf /var/lib/apt/lists/*
COPY --from=docker /usr/local/bin/docker /usr/local/bin/docker
COPY --from=docker /usr/local/libexec/docker/cli-plugins /usr/local/libexec/docker/cli-plugins

# "dotnet": the .NET SDK, for the backend's tests.
FROM mcr.microsoft.com/dotnet/sdk:10.0 AS dotnet
