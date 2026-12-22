# Deployment Guide - Senic POS SaaS Backend

This guide covers running the backend on a developer machine. Production is a Docker
Compose stack on Portainer; how it is released, configured, backed up and rolled back is in
[deploy/README.md](../deploy/README.md). There is no Kubernetes deployment (the manifests in
`backend/k8s/` have never been run on a real cluster and are not maintained).

## 📦 Prerequisites

### Required Tools

- Docker Desktop 24+ or Docker Engine 24+
- .NET 10 SDK (for local development)

### Database

- **PostgreSQL 16** is the only supported database. SQL Server is not supported.

## 🚀 Deployment Options

## Option 1: Local Development (Without Docker)

### Step 1: Setup Database

**PostgreSQL**:
```bash
# Install PostgreSQL
# macOS
brew install postgresql@16

# Ubuntu/Debian
sudo apt install postgresql-16

# Start PostgreSQL
sudo service postgresql start

# Create database
psql -U postgres
CREATE DATABASE SenicPosDb;
\q
```

### Step 2: Update Configuration

Edit `SenicPosSaaS.API/appsettings.Development.json`:
```json
{
  "ConnectionStrings": {
    "PostgreSQL": "Host=localhost;Port=5432;Database=SenicPosDb;Username=postgres;Password=yourpassword"
  }
}
```

### Step 3: Migrations

Nothing to do for local development: in the Development environment the API applies the
migrations in `SenicPosSaaS.Infrastructure/Data/Migrations` and seeds demo data on startup.

In any other environment the API migrates on startup only when `Database__MigrateOnStartup=true`
(the production stack sets it). Otherwise apply them yourself before starting the API:

```bash
cd backend
dotnet ef database update --project SenicPosSaaS.Infrastructure --startup-project SenicPosSaaS.API
```

### Step 4: Run Application

```bash
cd backend/SenicPosSaaS.API
dotnet run
```

Access:
- API: `http://localhost:5247`
- Swagger: `http://localhost:5247/swagger`

To run the web app against it, see `frontend/README.md` (`npm run dev`, port 5173).
Sign-in details for the seeded demo users are in `backend/README.md`.

---

## Option 2: Docker Compose (Recommended for Development)

### Step 1: Build and Run

```bash
cd backend

# Build and start all services
docker-compose up --build

# Or run in detached mode
docker-compose up -d --build
```

### Step 2: Verify Services

```bash
# Check running containers
docker ps

# View logs
docker-compose logs -f senicpos-api
docker-compose logs -f postgres

# Check API health
curl http://localhost:5000/health
```

### Step 3: Access Application

- Web app: `http://localhost:8080` (nginx; also forwards `/api` to the API)
- API: `http://localhost:5000`
- Swagger UI: `http://localhost:5000/swagger`
- PostgreSQL: `localhost:5432`
  - Database: `SenicPosDb`
  - Username: `postgres`
  - Password: `postgres`

### Step 4: Stop Services

```bash
# Stop services
docker-compose down

# Stop and remove volumes (clean state)
docker-compose down -v
```

---

## Option 3: Production (Docker Compose stack on Portainer)

Production runs `deploy/docker-compose.yml` as a Git-based Portainer stack:
`postgres` (PostgreSQL 16) → `backup-before-deploy` → `api` (migrates on startup, single
instance) → `web` (nginx + React), plus daily and offsite backups.

Releases go through one of two pipelines, **never both at once**:

- **Jenkins** (`Jenkinsfile`): GitHub → Jenkins → Harbor → Portainer. Runs the checks,
  publishes the `api` and `web` images to Harbor (on `main`), and after approval deploys with
  `deploy/portainer.mjs deploy` and waits until `/health` reports the new version.
- **GitHub Actions** (alternative, `.github/workflows/deploy.yml`): CI → images on GHCR
  (`sha-…` and `latest`) → Portainer redeploy → wait for `/health` → smoke test.

Everything else (first-time stack creation, secrets and stack variables in
`deploy/stack.env.example`, HTTPS reverse proxy, push notification keys, backup and restore,
rollback and the migration rules that make rollback safe) is in
[deploy/README.md](../deploy/README.md). Do not duplicate it here.

---

## 🔧 Environment-Specific Configuration

### Development
```json
{
  "ASPNETCORE_ENVIRONMENT": "Development",
  "Serilog:MinimumLevel:Default": "Debug",
  "ConnectionStrings:PostgreSQL": "Host=localhost;..."
}
```

Staging and production values are stack variables, listed with explanations in
`deploy/stack.env.example`.

---

## 🔐 Security Configuration

### Database User

**PostgreSQL**:
```bash
# Create dedicated user
psql -U postgres
CREATE USER senicpos_app WITH PASSWORD 'strong_password_here';
GRANT ALL PRIVILEGES ON DATABASE SenicPosDb TO senicpos_app;
\q
```

**Update connection string**:
```
Host=localhost;Port=5432;Database=SenicPosDb;Username=senicpos_app;Password=strong_password_here
```

### HTTPS

Outside Development the sign-in cookie is marked `Secure`, so the app must be served over
HTTPS or sign-in does not survive a page reload. Push notifications and installing the app
also need HTTPS. In production an HTTPS reverse proxy sits in front of the `web` container
(see deploy/README.md).

---

## 📊 Monitoring & Logging

### View Application Logs

**Docker Compose**:
```bash
docker-compose logs -f senicpos-api
```

In production, use the container logs in Portainer.

### Log Files

Application logs are stored in:
- Container: `/app/logs/senicpos-<date>.log`
- Local (development): `backend/SenicPosSaaS.API/logs/`

### Health Checks

```bash
# Basic health check
curl http://localhost:5000/health
```

---

## 🔄 Database Migrations

### Create New Migration

```bash
cd backend/SenicPosSaaS.API

dotnet ef migrations add MigrationName \
  --project ../SenicPosSaaS.Infrastructure \
  --startup-project .
```

Every migration must keep the previous release working against the new schema, so that a
rollback does not need a database restore. The rules are in deploy/README.md, section
*Rollback*.

### Apply Migrations

**Development**:
```bash
dotnet ef database update --project ../SenicPosSaaS.Infrastructure --startup-project .
```

**Production**: the `api` container applies pending migrations on startup
(`Database__MigrateOnStartup=true`), and only after `backup-before-deploy` has taken a
`pg_dump`. No manual step is needed.

---

## 🐛 Troubleshooting

### Issue: Connection to Database Failed

**Check database is running**:
```bash
# Docker Compose
docker-compose ps
```

**Test database connection**:
```bash
# PostgreSQL
psql -h localhost -U postgres -d SenicPosDb
```

### Issue: API Returns 500 Error

**Check logs**:
```bash
# Docker
docker-compose logs senicpos-api
```

### Issue: Migrations Not Applied

```bash
# Check migration status
dotnet ef migrations list --project SenicPosSaaS.Infrastructure --startup-project SenicPosSaaS.API

# Reapply migrations
dotnet ef database update --project SenicPosSaaS.Infrastructure --startup-project SenicPosSaaS.API
```

### Issue: Port Already in Use

```bash
# Find process using port
lsof -i :5000  # macOS/Linux
netstat -ano | findstr :5000  # Windows

# Kill process
kill -9 <PID>
```

---

## 📈 Performance Tuning

### Connection Pool Tuning

Edit `appsettings.json`:
```json
{
  "ConnectionStrings": {
    "PostgreSQL": "Host=localhost;Port=5432;Database=SenicPosDb;Username=postgres;Password=postgres;Pooling=true;MinPoolSize=5;MaxPoolSize=100"
  }
}
```

Indexes are part of the EF Core model and are created by migrations; do not add them by hand.

---

## 🔄 Backup & Recovery

### Local (Docker Compose in `backend/`)

```bash
# Backup
docker exec senicpos-postgres pg_dump -U postgres SenicPosDb > backup_$(date +%Y%m%d).sql

# Restore
docker exec -i senicpos-postgres psql -U postgres SenicPosDb < backup_20240101.sql
```

### Production

The stack backs up by itself (daily, before every deploy, and optionally offsite). Manual
backup, restore and offsite recovery are in deploy/README.md, section
*สำรองและกู้คืนฐานข้อมูล*.

---

## 📚 Additional Resources

- [deploy/README.md](../deploy/README.md) - production stack, Jenkins and GitHub Actions releases, backup, rollback
- [.NET Deployment Guide](https://learn.microsoft.com/en-us/dotnet/core/deploying/)
- [Docker Documentation](https://docs.docker.com/)
- [Portainer Documentation](https://docs.portainer.io/)
- [PostgreSQL Documentation](https://www.postgresql.org/docs/)

---

## 🆘 Support

For deployment issues:
1. Check logs first
2. Verify configuration
3. Review troubleshooting section
4. Create GitHub issue with details
5. Contact: support@senicpos.com
