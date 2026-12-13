# Ideas

Features and improvements worth building, none of them started. Bugs and tech debt go in [Issues](./ISSUES.md) instead. When an idea ships, delete it here and document the behavior in the relevant doc.

## Content

### Interactive demos in the research write-up

`quantum-scattering-research.md` marks each future demo with a "coming soon" blockquote naming an id (`inverse-problem`, `som-vs-fdtd`, `wigner`). Replace those with live demos embedded the same way as `wavepacket-2d` (see [Demos](./IMPLEMENTATION.md#demos)).

### Robotics hardware showcase (maybe)

For the Wisconsin Robotics electrical work: export boards to SVG and show them in a viewer with toggleable layers (copper, silkscreen, etc.). Not decided yet.

### Résumé page

A printable `/resume` rendered from one structured file in `content/`, with a print stylesheet so the browser's "Save as PDF" gives a clean one-pager. It replaces a separate résumé document that drifts out of date. About could link to it.

### Physics playground

A standalone page built on the `wavepacket-2d` demo where visitors draw their own potential (barriers, wells, slits) and fire packets at it. `wavepacket.ts` builds its potential from a single `Scatterer` shape, so the sim needs to accept an arbitrary potential grid, with the drawing canvas painting into it. Presets (double slit, tunneling barrier, harmonic well) give a starting point. Drawn setups could go in the URL fragment like scheduler share links.

## Utilities

### Scheduler degree progress

Show which requirements of a chosen major (or certificate) a plan satisfies, beside the existing prerequisite checks. The blocker is data: the catalog has courses only, so `course-data-scraper` would need to scrape program requirements from guide.wisc.edu, which are much less regular than course requisites and would need many hand overrides. The requirement trees could reuse the catalog's `all`/`any`/`atleast` nodes and `logic.ts`'s evaluation. Start with one major to judge the scraping effort.

## Site-wide

### "How this page got here" overlay

A toggle in the footer that annotates the current page with the path its requests took (Cloudflare edge, tunnel, nginx, Flask, VM), with real timings: Flask and nginx add `Server-Timing` headers, which the browser exposes through the Resource Timing API, and Cloudflare's `CF-Ray` gives the edge location. It turns [Architecture](./ARCHITECTURE.md) into something visitors can see. Static assets never reach Flask, so the overlay should show the difference between an asset and an `/api/` call.

### About page split: About Me, About You, About This

Redesign `/about` around the main "About Me" content, linking off to About You (exists) and a new About This page on how the site is built and run. About This carries what the footer can't fit: the stack, a short architecture tour (linking the "How this page got here" overlay), and the real monthly GCP bill. The footer keeps the build and uptime it already shows from `/api/site-info/`.

The bill comes from the BigQuery billing export (data starts 2026-12-09), which the VM can't read without a new service-account role. Either grant that and cache the month's total in `/api/site-info/` like uptime, or have a scheduled job outside the VM publish the total. Keep the billing account ID and the other project on the billing account out of whatever's published.

### Prerendering

The build already writes `<route>/index.html` for every route (`plugins/routeHtml.ts`) with that page's head tags, but the body is the same empty shell plus a `<noscript>` link list, so clients that don't run JavaScript see none of a page's own content. Prerendering would render each page to HTML at build time (`render` from `svelte/server`) and write that into the route's file instead. `main.ts` would then switch from `mount` to `hydrate`.

- **Gains:** visitors without JavaScript and simple crawlers see real content; content appears before the JS loads.
- **Costs:** anything that touches `window`, `localStorage`, or `document` while rendering breaks the build (theme handling, About You, the utilities), so it has to move into `onMount` or be guarded. The browser's render has to match the build's HTML or the page flickers. The theme is the main risk: `index.html`'s inline script applies it before the first paint, but components that read it while rendering (the theme toggle's label) would still differ from the build's. It's also a second render path, which CI's `pnpm build` now covers.
- **Scope:** start with the static pages (home, about, projects, project detail, contact). Utilities need JS and live data anyway, so they keep the plain shell. Mermaid diagrams stay client-side.

## Infrastructure

### On-demand staging

A second copy of the site at `stage.josephcicalese.com`, in its own GCP project, to test what [`just test-infra`](./DEVELOPMENT.md#vm-script-tests) can't model: real IAM, IAP SSH, Workload Identity Federation, the guest agent, swaps, and provider upgrades. It exists only while in use: `apply`, deploy, test, `destroy`. Its VM hours count against the billing account's one free e2-micro, so a few hours cost next to nothing; left up, it costs about one paid e2-micro. It's public while up, like the real site.

- **Terraform layout:** move everything per-site into a module (`infrastructure/modules/site/`: network, firewall, VM, secrets, release bucket, WIF, tunnel and its hostname record) used by two roots, `infrastructure/prod/` and `infrastructure/staging/`. Zone-wide Cloudflare resources (DNSSEC, CAA, DMARC, managed transforms, the `www` redirect ruleset, `status`, Google verification) stay in `prod/` only, or the two stacks fight over them; a zone allows one ruleset per phase. Prod's resources move into the module through `moved` blocks, and its `backend` block moves into `prod/` unchanged. Staging's state goes in prod's [state bucket](./INFRASTRUCTURE.md#resources) under the `staging` prefix. Acceptance check: prod's `plan` shows only moves.
- **Per-site inputs:** domain, project, tunnel name (`personal-website-staging`), and the WIF condition. Staging's provider accepts any branch, but only the `staging` GitHub environment, since testing a branch is the point. Its release bucket needs `force_destroy`. `tf.sh` and `just tf` take the environment and keep reading the Cloudflare API token from prod's project. `flask-secret` is created by hand once in the staging project and survives `destroy`.
- **Deploy workflow:** `deploy.yaml` gets an environment input. `DOMAIN`, the release bucket, `GCP_WIF_PROVIDER`, and `GCP_DEPLOYER_SA` become GitHub environment-scoped variables.
- **Loose ends:** `SITE_ORIGIN` is hardcoded, so on staging, canonical links point to prod (fine) and so does the file-share `curl` command (should use the page's origin). `infrastructure/test/run.sh` renders the startup script through `tf.sh` and needs to point at `prod/`. When it ships, document the layout in Infrastructure and the up/test/down procedure in the Runbook.
- Staging can't test the zone-wide Cloudflare resources; that would need a second domain.

### Edge cache for JSON assets

Cloudflare doesn't cache `.json` by default, so each browser's first scheduler visit fetches the catalog (`assets/course_data-<hash>.json`, ~250 KB precompressed) through the tunnel. A Cache Rule for `/assets/*` (a `cloudflare_ruleset` with phase `http_request_cache_settings`; the API token needs Zone → Cache Rules → Edit) would let the edge serve it. The gain is small.
