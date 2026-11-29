# Issues

Items are confirmed issues unless labelled **High** (priority), **Likely**, **Possible** (needs review), or **Minor**. **Cleanup** marks dead or redundant code whose removal shouldn't change behavior. Deliberate behavior that can look like a bug is listed in the [appendix](#appendix-non-issues).

## Backend

1. **Minor:** `GET /api/about-you/request-context/` returns the visitor's IP, location, and headers with no `Cache-Control`. Nothing caches it today (Cloudflare skips extensionless paths by default, and with no `Last-Modified` browsers don't cache it heuristically), but a future Cache Everything rule would serve one visitor's details to the next. `no-store` rules that out.
2. **Minor:** `uptime.py` reads the status page with no size cap, and `urlopen`'s 3 s timeout applies to each socket read, not the whole fetch. A misbehaving status page could exhaust memory with a huge body, or drip bytes and hold a Waitress thread indefinitely (the cache lets only one request wait, but that's the thread `MAX_CONCURRENT_TRANSFERS` keeps free).

## Infrastructure

1. The metadata-server block in `flaskapp-firewall.nft` matches only `flaskapp`, so every other non-root user can still get the VM service account's token and read both secrets. That includes the GitHub deployer, whose OS Login shell is otherwise kept away from root's secrets (`sudoers.tftpl`): a compromised deploy job could take the tunnel token and run its own `cloudflared` off the VM, which keeps working after its GitHub access is revoked. (It can already get `SECRET_KEY` by shipping code that runs as `flaskapp`.) Blocking every UID but root needs checking that nothing non-root needs the metadata server: OS Login's NSS module queries it when `/etc/oslogin_passwd.cache` misses, though `sudo` and `sshd` do their lookups as root.
2. **Minor:** `pnpm audit` reports two advisories with no in-range fix: minimatch 10 (moderate, via ESLint, which hasn't moved to minimatch 11) and KaTeX (low, prototype pollution, fixed in 0.18.2, outside `^0.16`). Neither sees untrusted input: minimatch is dev tooling, and the vulnerable KaTeX runs only at build time on the project write-ups (the browser gets its CSS, plus Mermaid's own, already patched, 0.18 copy). The KaTeX bump needs checking that `rehype-katex` accepts 0.18 and the math renders the same.
3. **Minor:** Nginx's per-IP rate limits use the full `CF-Connecting-IP`, so an IPv6 client can rotate through its /64 and get around `limit_req`. That also weakens the guessing limit in the appendix's access-key entry. Bucketing by /64 takes a `map` with a regex, which is fiddly with compressed (`::`) addresses.

## Class Scheduler

1. **Minor:** A shared `#plan=` link can list tens of thousands of courses (duplicates are allowed, and `MAX_PLAN_BYTES` only bounds the decompressed JSON at 256 KB), which could freeze the recipient's tab while it builds and renders the plan. Nothing is saved, so leaving the page ends it. A cap on total courses in `buildSchedule` would close it.

## File Share

1. **Likely:** `/api/fileshare/access/` has no `limit_conn`, and Nginx buffers a proxied response to disk (up to 1 GB each, by default) when the client reads slower than Waitress writes. Waitress then finishes in about a second and frees its transfer slot, so `MAX_CONCURRENT_TRANSFERS` doesn't bound this: someone who uploads an 80 MB file and starts ~70 slow downloads of it (the rate limit allows that in under 10 s) could fill the boot disk. Not reproduced; it relies on Cloudflare, which streams responses, passing the slow client's backpressure through the tunnel. The fix is `limit_conn` zones on a `location = /api/fileshare/access/`, not turning buffering off, which would let three slow downloads hold every transfer slot.
2. **Minor:** `fileshare_upload` reads `request.form` before taking a transfer slot, so when all three are taken, a fourth upload still parses its body (copying up to 80 MB into another temp file) on the thread `MAX_CONCURRENT_TRANSFERS` keeps free before getting its 503. It's brief, since Nginx and Waitress have already buffered the body, and `uploads_total` caps how many can stack up. Taking the slot first fixes it.

## Appendix: Non-Issues

These are deliberate. Don't report or "fix" them without revisiting the decision.

### Frontend

- `Home.svelte` hard-codes "Featured Projects" instead of using the project content (`lib/projects/content.ts`), so the owner chooses which projects to display.
- A dark system preference is ignored, and first-time visitors always get the light theme, because the site looks better in light mode.
- Visitors who chose dark see a brief flash of the light theme on load, since `index.html` hard-codes `data-theme="light"` and the saved theme is applied once the bundle runs. A blocking external script in `<head>` that set the theme from `localStorage` was tried (2026-11) and made the flash worse (the CSP rules out an inline script).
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
