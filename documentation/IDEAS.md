# Ideas

Features and improvements worth building, none of them started. Bugs and tech debt go in [Issues](./ISSUES.md) instead. When an idea ships, delete it here and document the behavior in the relevant doc.

## Content

### Interactive demos in the research write-up

`quantum-scattering-research.md` marks each future demo with a "coming soon" blockquote naming an id (`inverse-problem`, `som-vs-fdtd`, `wigner`). Replace those with live demos embedded the same way as `wavepacket-2d` (see [Demos](./IMPLEMENTATION.md#demos)).

### Robotics hardware showcase (maybe)

For the Wisconsin Robotics electrical work: export boards to SVG and show them in a viewer with toggleable layers (copper, silkscreen, etc.). Not decided yet.

## Site-wide

### Prerendering

The build already writes `<route>/index.html` for every route (`plugins/routeHtml.ts`) with that page's head tags, but the body is the same empty shell plus a `<noscript>` link list, so clients that don't run JavaScript see none of a page's own content. Prerendering would render each page to HTML at build time (`render` from `svelte/server`) and write that into the route's file instead. `main.ts` would then switch from `mount` to `hydrate`.

- **Gains:** visitors without JavaScript and simple crawlers see real content; content appears before the JS loads.
- **Costs:** anything that touches `window`, `localStorage`, or `document` while rendering breaks the build (theme handling, About You, the utilities), so it has to move into `onMount` or be guarded. The browser's render has to match the build's HTML or the page flickers. The theme is the main risk: `index.html` hard-codes `data-theme="light"`, so this needs a small inline script that sets the theme before the first paint. The CSP blocks inline scripts, and a blocking external script was already tried and made the flash worse (Issues appendix), so allow the inline one by hash: add its `'sha256-...'` to `script-src` in `nginx.conf.tftpl`, and have the build fail if the script's hash stops matching. Keep the script tiny and stable: the Nginx config ships through Terraform, not with releases, so a new hash needs a [config apply](./RUNBOOK.md#apply-vm-config-changes) alongside the deploy. It's also a second render path, which CI's `pnpm build` now covers.
- **Scope:** start with the static pages (home, about, projects, project detail, contact). Utilities need JS and live data anyway, so they keep the plain shell. Mermaid diagrams stay client-side.

### OG images

Link previews (Discord, Slack, iMessage, LinkedIn) use the page's `og:image`, which is currently the same 512px site icon for every page. Generate a 1200×630 image per project at build time (title + summary in the terminal style) and point each project's `og:image` at it, with a site-wide default for other pages. Turning an SVG template into a PNG needs a renderer, which probably means a build-only dependency (e.g. `@resvg/resvg-js`); the alternative is to make the images by hand once per project.

## Utilities

### File Share: QR codes

Show a QR code for the access key, so a file can go from laptop to phone without typing the key.

- Encode the download link (`#key=...`, which the page already opens), so scanning it lists the files.
- QR encoding is a few hundred lines to write by hand. A small, dependency-free library (e.g. `qrcode-generator`) is a reasonable exception to the no-new-dependencies rule.

## Infrastructure

### Remote Terraform state

Do this before [on-demand staging](#on-demand-staging). Terraform state is local and gitignored, with no locking and no history beyond `terraform.tfstate.backup`, and it holds the tunnel secret (`random_id.tunnel_secret`). Move it to a GCS bucket, which encrypts at rest and locks.

- In the prod config, create the bucket (`${project_id}-tfstate`, `us-central1` for the free tier, uniform access, public access prevention enforced, `prevent_destroy`) with versioning on and a lifecycle rule that keeps the last ~10 noncurrent versions. Apply, then add a `backend "gcs"` block with a `prefix` and run `terraform init -migrate-state`. Delete the local state files only once `plan` shows no changes.
- Versioning is the reason to do this first: if the staging refactor leaves bad state, restoring an older object version undoes it.
- The backend authenticates through Application Default Credentials, like the google provider, so `tf.sh` needs no new login.

### On-demand staging

A second copy of the site at `stage.josephcicalese.com`, in its own GCP project, to test what [`just test-infra`](./DEVELOPMENT.md#vm-script-tests) can't model: real IAM, IAP SSH, Workload Identity Federation, the guest agent, swaps, and provider upgrades. It exists only while in use: `apply`, deploy, test, `destroy`. Its VM hours count against the billing account's one free e2-micro, so a few hours cost next to nothing; left up, it costs about one paid e2-micro. It's public while up, like the real site.

- **Terraform layout:** move everything per-site into a module (`infrastructure/modules/site/`: network, firewall, VM, secrets, release bucket, WIF, tunnel and its hostname record) used by two roots, `infrastructure/prod/` and `infrastructure/staging/`. Zone-wide Cloudflare resources (DNSSEC, CAA, DMARC, managed transforms, the `www` redirect ruleset, `status`, Google verification) stay in `prod/` only, or the two stacks fight over them; a zone allows one ruleset per phase. Prod's resources move into the module through `moved` blocks, and its `backend` block moves into `prod/` unchanged. Staging's state goes in the same [bucket](#remote-terraform-state) under its own prefix. Acceptance check: prod's `plan` shows only moves.
- **Per-site inputs:** domain, project, tunnel name (`personal-website-staging`), and the WIF condition. Staging's provider accepts any branch, but only the `staging` GitHub environment, since testing a branch is the point. Its release bucket needs `force_destroy`. `tf.sh` and `just tf` take the environment and keep reading the Cloudflare API token from prod's project. `flask-secret` is created by hand once in the staging project and survives `destroy`.
- **Deploy workflow:** `deploy.yaml` gets an environment input. `DOMAIN`, the release bucket, `GCP_WIF_PROVIDER`, and `GCP_DEPLOYER_SA` become GitHub environment-scoped variables. Builds differ per environment because `VITE_BACKEND_URL` is baked in.
- **Loose ends:** `SITE_ORIGIN` is hardcoded, so on staging, canonical links point to prod (fine) and so does the file-share `curl` command (should use the page's origin). `infrastructure/test/run.sh` renders the startup script through `tf.sh` and needs to point at `prod/`. When it ships, document the layout in Infrastructure and the up/test/down procedure in the Runbook.
- Staging can't test the zone-wide Cloudflare resources; that would need a second domain.

### Terraform checks in CI

Worth doing once someone else (or CI) touches `infrastructure/`; until then, `just test-infra` and `just tf plan` on the operator's machine cover it. Nothing in CI runs `terraform fmt -check` or `terraform validate`, so a typo in `infrastructure/` surfaces only at `just tf plan`. Neither needs credentials: `init -backend=false` downloads the providers from `.terraform.lock.hcl` and `validate` never calls an API. They catch syntax, schema, and reference errors only; whether a change swaps the VM still shows only in `plan`.

New workflow `.github/workflows/infra.yaml`, triggered on `push` and `pull_request` with `paths: ['infrastructure/**', 'scripts/**', '.github/workflows/infra.yaml']` and `permissions: contents: read`:

1. `actions/checkout` (same SHA pin and `persist-credentials: false` as `test.yaml`).
2. `hashicorp/setup-terraform`, pinned to a commit SHA, with `terraform_version` set to the exact version used to apply (not `versions.tf`'s range), since `swap-order.test.sh` exists to catch Terraform upgrades changing swap behavior.
3. In `infrastructure/`: `terraform fmt -check -recursive -diff` (warn, like the other format checks), then `terraform init -backend=false -input=false` and `terraform validate` (fail: these are build errors, like `pnpm check`).
4. `shellcheck scripts/*.sh infrastructure/*.sh infrastructure/test/*.sh` from the repo root (warn). `shellcheck` is preinstalled on `ubuntu-latest`. The nvm `source` lines in `scripts/` raise SC1091 notes; silence them with `# shellcheck source=/dev/null`. The `.tftpl` files can't be linted as-is because of the `$${}` template escapes; `infrastructure/test/run.sh` lints their rendered output instead, but rendering needs Terraform state, which [remote state](#remote-terraform-state) would let CI read (along with GCP credentials, e.g. through the deploy workflow's Workload Identity pool).
5. `infrastructure/test/swap-order.test.sh` and `wait-for-vm.test.sh` need only Terraform and bash, so they can run here too (fail).

### Email Routing in Terraform

Email Routing is configured in the dashboard today ([Infrastructure](./INFRASTRUCTURE.md#resources)), so a zone rebuild loses it. Import `cloudflare_email_routing_settings` and `cloudflare_email_routing_dns` (both by zone ID) with `import` blocks. The repo is public, so rule destination addresses either go in a tfvars variable or stay in the dashboard.

### Shielded VM

In `infrastructure/main.tf`, add `secure_boot = true` to `local.vm_spec`, and to `google_compute_instance.default`:

```hcl
shielded_instance_config {
  enable_secure_boot          = local.vm_spec.secure_boot
  enable_vtpm                 = true
  enable_integrity_monitoring = true
}
```

Debian's GCE images are UEFI and support Shielded VM; e2 machines do too. vTPM and integrity monitoring are already GCP's defaults, so the real change is Secure Boot, which refuses unsigned kernel modules (none are used). Changing it in place would need a stop/start; through `vm_spec` it's a zero-downtime [swap](./INFRASTRUCTURE.md#vm-swaps) instead, and a VM that won't boot with it never replaces the old one. `./tf.sh plan` should show a swap.

### Tighter systemd sandboxing

`flaskapp.service.tftpl` has `ProtectSystem=strict`, `ProtectHome`, `PrivateTmp`, and `NoNewPrivileges`, but `systemd-analyze security flaskapp` still scores it as exposed. Safe additions for a non-root Python process that only serves HTTP on loopback and writes `data_path`:

```
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectControlGroups=yes
ProtectClock=yes
ProtectHostname=yes
ProtectProc=invisible
ProcSubset=pid
PrivateDevices=yes
RestrictNamespaces=yes
RestrictRealtime=yes
RestrictSUIDSGID=yes
LockPersonality=yes
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX
CapabilityBoundingSet=
SystemCallFilter=@system-service
SystemCallArchitectures=native
UMask=077
```

- `MemoryDenyWriteExecute=yes` is now worth trying too: it was left out because `cryptography` pulled in cffi, whose libffi trampolines can need writable-and-executable memory, and the backend no longer depends on it.
- `UMask=077` makes file-share files mode 600, which is fine because only `flaskapp` reads them.
- `vm/cloudflared.service.tftpl` already gets most of this from `DynamicUser=yes`; the `Protect*`, `Restrict*`, `LockPersonality`, `CapabilityBoundingSet=`, and `SystemCallFilter` lines apply there too. It needs `AF_INET AF_INET6 AF_UNIX` for the QUIC tunnel.
- **Test on the VM first:** edit `/etc/systemd/system/flaskapp.service`, `systemctl daemon-reload && systemctl restart flaskapp`, then `systemd-analyze security flaskapp`, `curl http://127.0.0.1:5000/api/health/`, and a file-share upload and download through the site. Only then commit the same lines to the templates and [apply them](./RUNBOOK.md#apply-vm-config-changes), which overwrites the hand edit.

### Cloudflare zone settings in Terraform

Always Use HTTPS, minimum TLS version, TLS 1.3, edge HSTS, and Bot Fight Mode are dashboard state (if set at all), so a zone rebuild loses them silently. Codify them in `infrastructure/cloudflare.tf`:

```hcl
resource "cloudflare_zone_setting" "website" {
  for_each = {
    always_use_https         = "on"
    automatic_https_rewrites = "on"
    min_tls_version          = "1.2"
    tls_1_3                  = "on"
    brotli                   = "on"
  }

  zone_id    = var.cloudflare_zone_id
  setting_id = each.key
  value      = each.value
}

# Separate because its value is an object, not a string.
resource "cloudflare_zone_setting" "hsts" {
  zone_id    = var.cloudflare_zone_id
  setting_id = "security_header"
  value = {
    strict_transport_security = {
      enabled            = true
      max_age            = 31536000
      include_subdomains = true
      preload            = false
    }
  }
}
```

- Check the dashboard values first (SSL/TLS → Edge Certificates, Speed → Optimization) and write the same ones, so the first `apply` changes nothing unintended; `plan` can't show that diff because the resource is new. Bot Fight Mode is a separate resource, `cloudflare_bot_management` with `fight_mode = true`, and is optional.
- The API token needs an extra permission, Zone → Zone Settings → Edit.
- Keep the Nginx `CF-Visitor` redirect and HSTS header: they're redundant once the edge settings are on, but they still work if the zone settings are ever lost.

### Edge cache for JSON assets

Cloudflare doesn't cache `.json` by default, so each browser's first scheduler visit fetches the catalog (`assets/course_data-<hash>.json`, ~250 KB precompressed) through the tunnel. A Cache Rule for `/assets/*` (a `cloudflare_ruleset` with phase `http_request_cache_settings`; the API token needs Zone → Cache Rules → Edit) would let the edge serve it. The gain is small.

### Edge rate limit for uploads

Cloudflare's free plan includes one rate-limiting rule. Pointing it at `/api/fileshare/upload/` (a few requests per IP per 10 s) would drop upload floods at the edge, before they cross the tunnel. It complements Nginx's per-visitor and total caps on concurrent uploads (`limit_conn`), since the edge counts requests, not concurrent ones.

- In Terraform it's a `cloudflare_ruleset` with phase `http_ratelimit`; like `www_redirect`, a zone gets one ruleset per phase. Check the free plan's limits first (it counts by IP only, with short fixed periods and block times) and pick values that fit.
- The API token needs permission to edit the zone's WAF rules.
