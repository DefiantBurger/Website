# Issues

Items are confirmed issues unless labelled **High** (priority), **Likely**, **Possible** (needs review), or **Minor**. **Cleanup** marks dead or redundant code whose removal shouldn't change behavior. Deliberate behavior that can look like a bug is listed in the [appendix](#appendix-non-issues).

## Backend

1. `FLASK_ENV`, which Flask removed in 2.3, is reused as the app's own dev/production switch (`main.py`, `create_app`, `scripts/dev.sh`, `flaskapp.service.tftpl`), so it reads as Flask config. Rename it (e.g. `PERSONALWEBSITE_ENV`, like `PERSONALWEBSITE_INSTANCE_PATH`). `main.py` treats an unset value as production, so the deploy and the [config apply](./RUNBOOK.md#apply-vm-config-changes) for the unit file can land in either order.
2. **Minor:** The message board's store and rate limiter and the footer's `uptime_cache` are module-level singletons shared by every app instance, which is why `conftest.py` resets them around each test. File share keeps its store in `app.extensions`, the Flask convention; the others should too.
3. **Cleanup:** Log calls build their message with f-strings (`main.py`, `create_app`); pass arguments instead (`logger.info('... %s', path)`) and add Ruff's `G` rules to `extend-select` to keep it that way.
4. **Cleanup:** Routes use `@views.route(path, methods=['GET'])` where `@views.get(path)` / `@views.post(path)` says the same thing.
5. **Cleanup:** `MessageBoardStore` caps its list with `pop(0)`; a `collections.deque(maxlen=...)` enforces the cap itself.
6. **Cleanup:** `test_views.py` imports helpers from `test_fileshare.py`. Move the shared ones (`token`, `ciphertext`, `encrypted_name`, `SALT`) into `conftest.py` or a non-test module, so test modules don't depend on each other.

## Frontend

1. In development the frontend calls Flask cross-origin (`http://localhost:5000`), so Flask enables CORS in development, instead of Vite's `server.proxy` forwarding `/api` to Flask so every environment is same-origin. The Deploy workflow also bakes `VITE_BACKEND_URL=https://josephcicalese.com` into the build, although `api.ts` and [Development](./DEVELOPMENT.md) say production builds use the page's own origin (it works because `www` redirects to the apex). With a proxy and relative URLs, `flask-cors`, the CORS branch in `create_app`, and `VITE_BACKEND_URL` can all go, and [on-demand staging](./IDEAS.md#on-demand-staging) no longer needs per-environment builds.
2. Visitors who chose dark see a brief flash of the light theme on load: `index.html` hard-codes `data-theme="light"`, and the saved theme is applied once the bundle runs. A blocking external script in `<head>` was tried (2026-11) and made the flash worse. The usual fix is a tiny inline script that sets `data-theme` from `localStorage` before the first paint, allowed by its hash: add `'sha256-...'` to `script-src` in `nginx.conf.tftpl`, and have the build fail if the script's hash stops matching. The Nginx config ships through Terraform, not with releases, so a new hash needs a [config apply](./RUNBOOK.md#apply-vm-config-changes) alongside the deploy; keep the script small and stable.
3. `splitFrontmatter` (`plugins/projects.ts`) only recognizes LF line endings. A write-up saved with CRLF loses its whole frontmatter and builds with the defaults, so a `published: false` draft goes live under a title made from its file name.
4. **Cleanup:** `eslint.config.js` builds its config with `ts.config()`, which typescript-eslint deprecates in favor of ESLint's own `defineConfig()` (from `eslint/config`).
5. **Cleanup:** `remark-math` and `rehype-katex` run only at build time but are listed in `dependencies`, while the rest of the Markdown pipeline is in `devDependencies`. `katex` belongs in `dependencies`, since the browser loads its CSS.
6. **Cleanup:** `crypto.ts` hand-writes base64url conversion. `Uint8Array.prototype.toBase64({ alphabet: 'base64url', omitPadding: true })` and `Uint8Array.fromBase64` replace it, but only since September 2025 in every major browser, so switching drops File Share for browsers older than that.
7. **Cleanup:** `app.css` defines the dark theme on `:root` and light as the override, although light is the default. The `--color-*-opacity-NN` names give the dark theme's opacity, which light doesn't use; `color-mix(in srgb, var(--color-text-primary) 10%, transparent)` would derive them from the base colors instead. The variables `demos/colormap.ts` reads must stay hex or `rgb()`.

## CI

1. `test.yaml` runs Ruff, `ruff format --check`, ESLint, and Prettier with `|| echo '::warning::...'`, so lint and format failures never fail the run and can sit on `main` unnoticed. Drop the fallbacks so they fail the job. A failed step skips the rest of the job, so give the later steps `if: ${{ !cancelled() }}` to still see test results after a lint failure.

## Infrastructure

1. The metadata-server block in `flaskapp-firewall.nft` matches only `flaskapp`, so every other non-root user can still get the VM service account's token and read both secrets. That includes the GitHub deployer, whose OS Login shell is otherwise kept away from root's secrets (`sudoers.tftpl`): a compromised deploy job could take the tunnel token and run its own `cloudflared` off the VM, which keeps working after its GitHub access is revoked. (It can already get `SECRET_KEY` by shipping code that runs as `flaskapp`.) Blocking every UID but root needs checking that nothing non-root needs the metadata server: OS Login's NSS module queries it when `/etc/oslogin_passwd.cache` misses, though `sudo` and `sshd` do their lookups as root.
2. **Minor:** `pnpm audit` reports two advisories with no in-range fix: minimatch 10 (moderate, via ESLint, which hasn't moved to minimatch 11) and KaTeX (low, prototype pollution, fixed in 0.18.2, outside `^0.16`). Neither sees untrusted input: minimatch is dev tooling, and the vulnerable KaTeX runs only at build time on the project write-ups (the browser gets its CSS, plus Mermaid's own, already patched, 0.18 copy). The KaTeX bump needs checking that `rehype-katex` accepts 0.18 and the math renders the same.
3. **Minor:** Nginx's per-IP rate limits use the full `CF-Connecting-IP`, so an IPv6 client can rotate through its /64 and get around `limit_req`. That also weakens the guessing limit in the appendix's access-key entry. Bucketing by /64 takes a `map` with a regex, which is fiddly with compressed (`::`) addresses.
4. **Minor:** Nginx reads the visitor's IP from the raw `CF-Connecting-IP` header (`limit_req_zone`, `limit_conn_zone`, `X-Forwarded-For`) instead of through the realip module (`set_real_ip_from 127.0.0.1; real_ip_header CF-Connecting-IP;`). With realip, `$remote_addr` is the visitor, so limits can key on the fixed-size `$binary_remote_addr` (more visitors per zone), and Nginx's own logs show real IPs. It doesn't fix entry 3.
5. **Cleanup:** The VPC and subnet keep tutorial names (`my-custom-mode-network`, `my-custom-subnet`). Renaming replaces both and the VM with them, so it's only worth doing alongside a planned [swap](./INFRASTRUCTURE.md#vm-swaps), after reading the plan.

## Appendix: Non-Issues

These are deliberate. Don't report or "fix" them without revisiting the decision.

### Frontend

- `Home.svelte` hard-codes "Featured Projects" instead of using the project content (`lib/projects/content.ts`), so the owner chooses which projects to display.
- A dark system preference is ignored, and first-time visitors always get the light theme, because the site looks better in light mode.
- The router doesn't manage scroll position: Back/Forward don't restore it, and a link to a `#section` may not scroll there once the page renders. Restoring it was tried (2026-11) and dropped. Content renders asynchronously (project Markdown, then Mermaid), so the position had to be held while the layout settled, which felt jittery and drifted on pages whose diagrams resize after load.
- The About You map requests tiles from `tile.openstreetmap.org`, which shows a third party the visitor's approximate location, while the page says there are no trackers. The page exists to show that this is possible, so the lack of a disclosure or privacy policy isn't treated as an issue.

### Backend

- Production logs each request's path and visitor IP to journald, so the owner can tell their own requests from visitors and bots.

### Infrastructure

- The three `/api/` locations in `nginx.conf.tftpl` each repeat `include api_proxy_params.conf` and a `limit_req` line. Nested locations don't inherit `proxy_pass`, and the `limit_req` lines differ (`delay=5` vs `nodelay`), so there's nothing worth sharing.

### Class Scheduler

- Plans are saved only in the URL fragment, not browser storage or the server, so there are no users to manage. Reaching the scheduler through a site link (no fragment) shows the default plan; Back or the bookmarked URL restores yours.

### File Share

- Uploads need no login, so anyone can upload, and about a dozen 80 MB uploads (or 1,000 tiny ones) evict everyone's files. The service is for quick, casual sharing, not permanent storage. Files become inaccessible after 10 minutes, which makes hosting malware on it unrealistic.
- The upload cap is set in both Nginx (`81M`) and `MAX_FILE_BYTES`. Nginx's config ships through Terraform and Flask's limit with each release, so one shared value would tie a config apply to every deploy that changes it. `test_app.py` fails if Flask's limit stops fitting under Nginx's.
- Chrome asks before "Download All" saves several files, since each download starts after an `await`. Users expect multiple downloads there, so the prompt is fine.
- Access keys have no minimum length. Each online guess costs the guesser one PBKDF2 run, and Nginx's per-IP rate limit is the only other limit; a correct guess also lets someone replace those files. A file is only as secure as the key its owner chooses, which is why the page offers generated keys ([File Share](./UTILITIES.md#file-share)).
