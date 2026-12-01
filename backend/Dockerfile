# Build stage
FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src

# Copy solution and project files
COPY SenicPosSaaS.sln ./
COPY SenicPosSaaS.Domain/SenicPosSaaS.Domain.csproj SenicPosSaaS.Domain/
COPY SenicPosSaaS.Application/SenicPosSaaS.Application.csproj SenicPosSaaS.Application/
COPY SenicPosSaaS.Infrastructure/SenicPosSaaS.Infrastructure.csproj SenicPosSaaS.Infrastructure/
COPY SenicPosSaaS.API/SenicPosSaaS.API.csproj SenicPosSaaS.API/
COPY SenicPosSaaS.Tests/SenicPosSaaS.Tests.csproj SenicPosSaaS.Tests/

# Restore dependencies
RUN dotnet restore

# Copy everything else
COPY . .

# Build the application
WORKDIR /src/SenicPosSaaS.API
RUN dotnet build -c Release -o /app/build

# Publish stage
FROM build AS publish
RUN dotnet publish -c Release -o /app/publish /p:UseAppHost=false

# Runtime stage
FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS final
WORKDIR /app

# Install curl for healthchecks
# Ubuntu's main package servers are sometimes unreachable for an hour (1 Dec 2026: every build
# failed here). Then the same packages are taken from Canonical's mirror in Azure; apt checks
# their signatures either way. Without the timeouts one dead server holds a build for minutes.
RUN set -eu; \
    fetch() { apt-get update -o Acquire::Retries=2 -o Acquire::http::Timeout=15 -o Acquire::https::Timeout=15 \
        && apt-get install -y --no-install-recommends curl; }; \
    fetch || { sed -i -E 's#https?://(archive|security)\.ubuntu\.com#http://azure.archive.ubuntu.com#g' /etc/apt/sources.list.d/ubuntu.sources; fetch; }; \
    rm -rf /var/lib/apt/lists/*

# Copy published app
COPY --from=publish /app/publish .

# Create logs directory
RUN mkdir -p /app/logs && chmod 777 /app/logs

# Uploaded pictures; a volume is mounted here (deploy/docker-compose.yml)
RUN mkdir -p /app/uploads && chmod 777 /app/uploads

# Ports: 8080 is the public API, which nginx proxies to. 8081 is the integration API of the
# tenants platform (PlatformIntegration__InternalPort); it serves nothing else but /health and
# must never be published to the host or proxied (deploy/docker-compose.yml).
EXPOSE 8080
EXPOSE 8081

# Set environment variables. The API adds a listener for the internal port itself.
ENV ASPNETCORE_URLS=http://+:8080
ENV PlatformIntegration__InternalPort=8081
ENV ASPNETCORE_ENVIRONMENT=Production

# Reported by GET /health so a deployment can confirm which build is running.
# Declared last so that changing it does not invalidate the layers above.
ARG APP_VERSION=dev
ENV APP_VERSION=$APP_VERSION

# Health check
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD curl --fail http://localhost:8080/health || exit 1

ENTRYPOINT ["dotnet", "SenicPosSaaS.API.dll"]
