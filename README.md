# Semantic Gateway API

NestJS backend starter with PostgreSQL + pgvector, Redis, and Prisma.

## Requirements

- Node.js 24 LTS (see `.nvmrc`)
- Docker Desktop / Docker Engine with Compose v2

## Run with Docker

```bash
Copy-Item .env.example .env # PowerShell; use cp on macOS/Linux
docker compose up --build
```

The API is at `http://localhost:3000/api/health`. PostgreSQL is exposed on 5432 and Redis on 6379. The local database credentials in `.env.example` are for development only.

## Run the API on the host

```bash
npm install
npm run db:generate
npm run start:dev
```

Start the database services first with `docker compose up postgres redis -d`. Copy `.env.example` to `.env` before running commands that load Prisma config.

## Prisma and pgvector

Prisma ORM 7 uses the PostgreSQL driver adapter and `prisma.config.ts`. To create the initial migration:

```bash
npm run db:generate
npm run db:migrate -- --name init
```

The PostgreSQL image enables the `vector` extension at first initialization. To use vector columns or vector operators, add the corresponding SQL migration because Prisma does not model every pgvector feature natively.
