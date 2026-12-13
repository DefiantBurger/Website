# Development

Setup is in the [README](../README.md#quick-start); how the code is organized is in [Implementation](./IMPLEMENTATION.md).

## Scripts

Scripts live in `scripts/` (Terraform's stay in `infrastructure/`), and the root `justfile` runs them all. Run `just` to list the recipes; each script also runs directly and takes `--help`.

| Recipe | Script | Does |
| --- | --- | --- |
| `just dev` | `dev.sh` | Runs the backend on :5000 and the Vite dev server on :5173 (which forwards `/api/` to the backend, like Nginx in production), stops both on Ctrl+C, and defaults the [environment](#environment). |
| `just test` | `test.sh` | Every [check](#checks) except the VM script tests; `--no-browser` skips smoke + a11y. |
| `just format` | `format.sh` | Formats every file (Ruff + Prettier). |
| `just outdated` | `outdated.sh` | Lists pins with newer releases ([details](#updating-dependencies)). |
| `just check-docs` | `check-docs.sh` | Checks that links between docs resolve, and that doc names and headings mentioned in code still exist. |
| `just icons` | `gen-icons.sh` | Regenerates the PNG/ICO icons from `frontend/public/favicon.svg` ([details](./IMPLEMENTATION.md#routing)). |
| `just deploy` | `deploy.sh` | Deploys `origin/main` and follows the run ([Runbook](./RUNBOOK.md#ship-a-change)). |
| `just tf <args>` | `infrastructure/tf.sh` | Terraform with the Cloudflare token loaded ([Infrastructure](./INFRASTRUCTURE.md)). |
| `just ssh [args]` | `infrastructure/ssh.sh` | Shell or command on the VM ([Runbook](./RUNBOOK.md#verify-service-health)). |
| `just test-infra` | `infrastructure/test/run.sh` | The [VM script tests](#vm-script-tests). |

## Environment

`dev.sh` defaults these if unset:

| Variable | Default | Effect |
| --- | --- | --- |
| `PERSONALWEBSITE_ENV` | `development` | `development`: Flask debug server. `production` (the default when running `main.py` directly): Waitress on `127.0.0.1`. |
| `PORT` | `5000` | Backend port, which Vite's `/api/` proxy also reads. |
| `SECRET_KEY` | `local-dev-secret` | Required by the backend; also the file-share label pepper. |

Nothing reads a `.env` file automatically; to use one, run `uv run --env-file .env main.py` from `backend/`.

## Checks

```bash
cd backend && uv run pytest --cov=app
cd backend && uv run ruff check --fix . && uv run ruff format .
cd frontend && pnpm test                 # unit and component tests (Vitest; test:coverage for coverage)
cd frontend && pnpm check                # svelte-check + tsc
cd frontend && pnpm lint && pnpm format  # ESLint + Prettier (format:check to verify only)
cd frontend && pnpm smoke                # browser smoke test
cd frontend && pnpm a11y                 # axe-core scan
cd frontend && pnpm lighthouse           # Lighthouse report of every page (production)
just check-docs                          # doc links
```

- **`just test`** continues past failures and prints a pass/fail summary (exit 1 if any failed). For the browser checks it reuses dev servers already on :5000/:5173, or starts `dev.sh` itself (log in `$TMPDIR/test-sh-dev.log`).
- **Config:** Ruff in `backend/pyproject.toml`; Prettier and ESLint in `frontend/.prettierrc.json` and `frontend/eslint.config.js` (`eslint-config-prettier` keeps them from conflicting). Prettier covers all of `frontend/` except `dist/`, `lighthouse-reports/`, the lockfile, and the scheduler's catalog and default plan, project Markdown included.
- **Backend tests** (`backend/tests/`) get a temporary instance directory per test (`conftest.py`), so they never touch real file-share storage. A test that builds its own app should pass `instance_path` too, since creating an app empties its file-share directory.
- **Unit tests** (`frontend/tests/unit/*.test.ts`) run on Vitest in Node, configured in the `test` block of `vite.config.ts`. They run through Vite, so rune files and `import.meta.env` load too, but compiled for the server, where effects never run: test a class that sets up `$effect`s as a component test instead (like `playback.svelte.test.ts`).
- **Component tests** (`frontend/tests/component/*.test.ts`) run in the installed Google Chrome (headless) through Vitest browser mode and `vitest-browser-svelte`, so layout, focus, and the clipboard are real; a failure saves a screenshot under `frontend/.vitest/`. Their locators don't understand CSS alt text (`content: '[' / ''`), so match those names with a regex. Unlike Testing Library, `toHaveTextContent` matches exactly (`toMatchTextContent` takes a substring or regex), and `render`'s queries search the whole page (`.locator.getBy…` stays inside the component).
- `pnpm test:coverage` writes a coverage report of `src/` and `plugins/`, merged from both, to `frontend/coverage/`. A `test.fails` test documents a known bug without failing the suite.
- **`pnpm smoke`** loads every route and fails on a missing heading, an uncaught exception, a console error, or a 4xx/5xx API response, then checks client-side navigation, trailing-slash redirects, the 404 suggestion, theme persistence, the mobile nav menu, and opening the shell to run `cd`.
- **`pnpm a11y`** runs axe-core (WCAG 2.2 A/AA plus best practices) on every route, one project page, and two 404 paths (an unknown page and an unknown project), in both themes at desktop and phone width, with the shell open on the home page. Nothing is excluded, Mermaid diagrams included. Screen-reader flow, focus handling, and drag-and-drop still need a manual check.
- **`pnpm lighthouse`** audits every page in the target's `sitemap.xml` with a pinned Lighthouse run through `pnpm dlx` (downloaded on first use), one page at a time, and writes HTML and JSON reports to `frontend/lighthouse-reports/`. It targets production by default, because the dev server is unbundled and `pnpm preview` lacks Nginx's compression and headers; set `LIGHTHOUSE_BASE_URL` to audit a preview build instead. It uses the desktop preset; `--mobile` switches to Lighthouse's default mobile emulation, and path arguments limit the run to those pages. It's not part of `just test`.
- Both browser scripts need the site running (`just dev`, or the backend plus `pnpm preview` on :4173, which proxies `/api/` the same way), drive the installed Google Chrome through Playwright (or run `pnpm exec playwright install chromium`), and accept `TEST_BASE_URL` to target another host.

### VM Script Tests

`just test-infra` checks everything that reaches the VM, locally, in about 5 minutes:
- It runs the rendered startup script in Debian 13 containers with systemd, with `gcloud`, `sysctl`, and the metadata server stubbed. The scenarios cover first boot, reruns, config changes and their failure handling, and a new VM in a swap whose release is good, broken, or can't reach the tunnel. They also check the metadata firewall, the upload caps, that the deploy script refuses tarballs that could run code as root, and that the real backend's file share, message board, and uptime fetch work inside `flaskapp`'s sandbox (the uptime check needs internet access).
- It also tests `wait-for-vm.sh`, and Terraform's swap ordering with a local stand-in config.

It needs Docker, shellcheck, Terraform, uv, and `tf.sh`'s gcloud login (rendering reads Terraform state). Run it after changing anything in `infrastructure/` that reaches the VM. It can't model GCE itself (the guest environment, IAM, a real tunnel), so watch the first real run of anything new.

### CI

The workflows set up uv, pnpm, and Node through `.github/actions/setup`.

- ***Test*** (`test.yaml`) runs on PRs and on pushes to `main` that change more than docs: backend `ruff check`, `ruff format --check`, and `pytest --cov=app`; frontend `lint`, `format:check`, `check`, `test:coverage`, and `build`; and `pnpm smoke` and `pnpm a11y` against the build in `pnpm preview`, with the backend behind its proxy. A lint or format failure fails the job, but the steps after it still run. Both test jobs upload coverage to Codecov as separate `backend` and `frontend` flags (`codecov.yml`), each with its own README badge. It skips `check-docs.sh`.
- ***Infra*** (`infra.yaml`) runs on PRs and pushes to `main` that change `infrastructure/` or `scripts/`, with no credentials: `terraform fmt -check` and shellcheck (warn), `terraform validate` (on `init -backend=false`), and the swap-ordering and `wait-for-vm.sh` [VM script tests](#vm-script-tests). The rest of those tests need Docker and Terraform state, so they stay local. Keep its `terraform_version` at the version you apply with.
- *Deploy* is described under [Infrastructure](./INFRASTRUCTURE.md#deploy-workflow).

## Updating Dependencies

Nothing updates automatically. Dependabot security alerts (Security tab, email) flag vulnerable packages right away. For routine drift, the *Outdated* workflow (`outdated.yaml`) runs monthly, or on demand from the Actions tab, and keeps one "Outdated dependencies" issue listing every pin with a newer release: packages, Terraform providers, Actions, and a boot image older than 60 days. `just outdated` prints the same report locally. Update by hand, then run `just test`:

```bash
cd frontend && pnpm outdated && pnpm update -i --latest
cd backend && uv tree --outdated --depth 1 && uv lock --upgrade && uv sync
```

Both package managers skip releases younger than three days, so a freshly compromised version can't land in a lockfile: `minimumReleaseAge` in `frontend/pnpm-workspace.yaml` and `exclude-newer` under `[tool.uv]` in `backend/pyproject.toml`. To take an urgent fix sooner, exempt that one package (`minimumReleaseAgeExclude: [<name>]` or `exclude-newer-package = { <name> = false }`) and remove the exemption once the release is three days old.

GitHub Actions are pinned by commit SHA in `.github/workflows/` and `.github/actions/`; bump those by hand too, keeping the `# vX.Y.Z` comment, which the report reads. Terraform providers update through `versions.tf` and `just tf init -upgrade`, then `just tf plan`.
