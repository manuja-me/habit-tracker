<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Local Checks and Pre-Commit Hooks

This repository uses [Lefthook](https://github.com/evilmartians/lefthook), ESLint, and Prettier to enforce code quality and formatting before commit and in CI.

### Install Git Hooks

Running `npm install` or `npm ci` installs Git hooks automatically via the `prepare` script in `package.json`:

```bash
npm ci
```

If you ever reset or modify your local Git hooks, you can re-sync them manually with:

```bash
npx lefthook install
```

### Run Pre-Commit Hooks

```bash
npx lefthook run pre-commit
```

To auto-format files locally:

```bash
npm run format
```

## Verification Commands

Run the same checks executed in GitHub Actions (`.github/workflows/ci.yml`) locally before pushing:

- `npm run lint` — Run ESLint checks (fails on warnings)
- `npm run format:check` — Check formatting with Prettier
- `npm run typecheck` — Run strict TypeScript typechecking (`tsc --noEmit`)
- `npm test` — Run all automated tests (`node --experimental-strip-types --test tests/*.test.mjs`)
- `npm run build` — Build the production Next.js bundle
- `npm audit --audit-level=high` — Check dependencies for high or critical security advisories
