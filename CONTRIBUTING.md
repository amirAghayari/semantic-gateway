# Contributing to Semantic Gateway

Thanks for your interest in improving Semantic Gateway. Contributions of bug reports, documentation, tests, and code are welcome. For substantial changes, open an issue first so the scope and approach can be discussed before implementation.

## Development setup

You need Node.js 24.11 or newer in the Node 24 release line, npm 10 or newer, and Docker with Compose v2. The repository pins Node 24 in `.nvmrc`.

1. Fork the repository and clone your fork.
2. Install dependencies with `npm ci`.
3. Copy `.env.example` to `.env` and configure the required local secrets and the API key for the selected `LLM_PROVIDER`. Do not commit `.env` or real credentials.
4. Start PostgreSQL and Redis with `docker compose up postgres redis -d`, or start the full stack with `docker compose up --build`.
5. Generate the Prisma client and apply migrations:

   ```bash
   npm run db:generate
   npm run db:deploy
   ```

See the README for Docker, Mailpit, environment, and database details. The sample database credentials are for local development only.

## Making a change

- Create a focused branch from the default branch. Use a descriptive name such as `fix/auth-refresh-race` or `docs/contributing-guide`.
- Keep changes scoped to one issue or concern where practical.
- Follow the existing NestJS module structure, TypeScript conventions, validation patterns, and error handling.
- Add or update tests when behavior changes. Keep tests deterministic and avoid real provider calls or production data.
- For schema changes, add a new Prisma migration; do not rewrite migrations that may already have been applied elsewhere. Describe rollout or data migration implications in the pull request.
- Update README or other documentation when configuration, API behavior, deployment, or operational behavior changes.
- Never commit credentials, tokens, personal data, generated build output, or local environment files.

## Verify your work

Before opening a pull request, run the project's verification script:

```bash
npm run verify
```

This runs type checking, formatting checks, tests, and a production build. Database migration changes should also be checked with:

```bash
npm run db:deploy
```

CI runs these checks on pushes and pull requests, and separately deploys the checked-in migrations against PostgreSQL with pgvector.

## Pull requests

Open a pull request against the default branch and include:

- The problem being addressed and why the change is needed.
- A summary of the implementation, including important tradeoffs.
- The commands or scenarios used to verify it and their results.
- Any API, configuration, migration, security, or compatibility impact.
- Links to related issues and screenshots or sample requests when they clarify the change.

Keep the pull request focused, respond to review feedback, and update it when requested. Do not mark work as complete if required checks are failing or known limitations are not disclosed.

## Commit messages

Use a short, descriptive imperative subject. Conventional Commit prefixes are welcome, for example `fix: handle refresh token reuse` or `docs: clarify local email setup`.

## Security issues

Do not report exploitable vulnerabilities in public issues. Follow the private reporting guidance in [SECURITY.md](SECURITY.md).

## Licensing contributions

This project is distributed under the Apache License 2.0. By intentionally submitting a contribution for inclusion, you agree that it is offered under that license, consistent with section 5 of the license. Only submit work that you created or are authorized to contribute, and disclose any third-party material and its license.

## Community standards

Participation is subject to the expectations in [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
