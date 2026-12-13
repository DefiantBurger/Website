#!/usr/bin/env bash
# Runs the rendered startup script in Debian 13 containers with systemd (see image/ for
# what's stubbed): first boot, reruns, config changes, failures, and the new VM in a swap.
# Four VMs run in parallel. KEEP=1 leaves the containers up for poking at.
#
#   infrastructure/test/vm.test.sh <render dir>   # startup.sh and files/, from run.sh
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=lib.sh
source "$HERE/lib.sh"
R="${1:?render dir}"
BASE="$R/startup.sh"
OUT="$R/vm-test"
IMAGE=pw-vm-test
GROUPS_=(main swap broken tunnel)
GOOD=1111111111111111111111111111111111111111
BROKEN=2222222222222222222222222222222222222222
SHA=0123456789abcdef0123456789abcdef01234567
mkdir -p "$OUT"

cleanup() {
	[[ "${KEEP:-}" == 1 ]] && return
	for group in "${GROUPS_[@]}"; do docker rm -f "pw-vm-$group" >/dev/null 2>&1; done
}
trap cleanup EXIT

x() { docker exec "$C" bash -c "$1"; }
start_vm() {
	C="$1"
	docker rm -f "$C" >/dev/null 2>&1
	docker run -d -t --name "$C" --cgroupns=private --cap-add SYS_ADMIN --cap-add NET_ADMIN --security-opt apparmor=unconfined \
		--tmpfs /run --tmpfs /run/lock --add-host metadata.google.internal:127.0.0.2 "$IMAGE" >/dev/null
	local state
	for _ in $(seq 1 30); do
		state="$(docker exec "$C" systemctl is-system-running 2>/dev/null)"
		[[ $state == running || $state == degraded ]] && break
		sleep 1
	done
	x 'mkdir -p /etc/test && echo v1 > /etc/test/suffix'
}
# run <script>: copy it in and run it; sets RC and LOG.
run() {
	docker cp -q "$1" "$C:/root/startup.sh"
	LOG="$(x 'bash /root/startup.sh' 2>&1)"
	RC=$?
}
updated() { grep -c '^Updated ' <<< "$LOG"; }
logged() { grep -q -- "$1" <<< "$LOG"; }
# variant <base> <dest> <content> <out>: the base script with one vm_files entry's content replaced.
variant() {
	local b64
	b64="$(printf '%s' "$3" | base64 -w0)"
	sed "s#^\(\twrite_file $2 [0-9]* root:root < <(base64 --decode <<< '\)[^']*#\1$b64#" "$1" > "$4"
	grep -q "$b64" "$4" || { echo "variant for $2 didn't apply"; exit 1; }
}
invocation() { x "systemctl show -p InvocationID --value $1"; }
leftovers() { x "find /etc/default /etc/rsyslog.d /etc/nginx /etc/nftables.d /etc/sudoers.d /etc/systemd/system /etc/sysctl.d /etc/apt/apt.conf.d /usr/local/sbin /etc/personalwebsite /etc/cloudflared -name '.*.??????' | wc -l"; }
ready_attr() { x "grep '^personalwebsite/ready ' /var/log/guest-attributes 2>/dev/null | tail -1 | cut -d' ' -f2"; }
started_at() { x "systemctl show -p ActiveEnterTimestampMonotonic --value $1"; }
http_code() { x "curl -s -o /dev/null -w %{http_code} http://127.0.0.1$1"; }
# slow_upload <visitor ip>: an upload throttled so it stays in flight (needs /tmp/body).
slow_upload() { docker exec -d "$C" curl -s -o /dev/null -H "CF-Connecting-IP: $1" ${2:+-H "Cf-Pseudo-IPv4: $2"} --limit-rate 20k --data-binary @/tmp/body http://127.0.0.1/api/fileshare/upload/; }
# slow_download <visitor ip>: a download read slowly enough that it stays in flight.
slow_download() { docker exec -d "$C" curl -s -o /dev/null -H "CF-Connecting-IP: $1" --limit-rate 20k --data-binary x http://127.0.0.1/api/fileshare/access/; }
# download_code <visitor ip>: a download's status, read at full speed.
download_code() { x "curl -s -o /dev/null -w %{http_code} -H 'CF-Connecting-IP: $1' --data-binary x http://127.0.0.1/api/fileshare/access/"; }
# upload_code <visitor ip>: a tiny upload's status; the stub app answers 501 to anything Nginx lets through.
upload_code() { x "curl -s -o /dev/null -w %{http_code} -H 'CF-Connecting-IP: $1' ${2:+-H 'Cf-Pseudo-IPv4: $2'} --data-binary x http://127.0.0.1/api/fileshare/upload/"; }
# publish <good|broken>: put that release in the stub bucket.
publish() { docker cp -q "$OUT/$1" "$C:/etc/test/release"; }
# install_release <name>: a healthy release on disk, as if deployed earlier.
install_release() {
	docker cp -q "$OUT/src-good" "$C:/opt/personalwebsite/releases/$1"
	x "r=/opt/personalwebsite/releases/$1; mkdir -p \$r/backend/.venv/bin && ln -sf /usr/bin/python3.13 \$r/backend/.venv/bin/python3 && touch \$r/.complete && chown -R root:root \$r"
}

# make_release <name> <commit sha> <main.py>: a tarball and its bucket metadata.
make_release() {
	local src="$OUT/src-$1"
	mkdir -p "$src/backend" "$src/frontend/dist" "$OUT/$1"
	printf '%s\n' "$3" > "$src/backend/main.py"
	: > "$src/backend/requirements.txt" # pip accepts an empty hash-pinned file.
	echo '<!doctype html><title>test release</title>' > "$src/frontend/dist/index.html"
	# The .gz differs from the file, so a check can tell gzip_static from on-the-fly gzip.
	mkdir -p "$src/frontend/dist/assets"
	echo plain > "$src/frontend/dist/assets/app.js"
	echo precompressed | gzip > "$src/frontend/dist/assets/app.js.gz"
	tar -czf "$OUT/$1/release.tar.gz" -C "$src" backend frontend
	echo "$2 $(sha256sum "$OUT/$1/release.tar.gz" | cut -d' ' -f1) 1" > "$OUT/$1/fields"
}
make_release good "$GOOD" "import http.server, os
class H(http.server.BaseHTTPRequestHandler):
	def do_GET(self):
		self.send_response(200 if self.path == '/api/health/' else 404)
		self.end_headers()
	def do_POST(self):
		if self.path != '/api/fileshare/access/':
			return self.send_error(501)
		self.rfile.read(int(self.headers['Content-Length']))
		# Larger than Nginx's memory buffers and the socket buffers, so a slow reader stays in flight.
		body = bytes(20_000_000)
		self.send_response(200)
		self.send_header('Content-Length', str(len(body)))
		self.end_headers()
		self.wfile.write(body)
http.server.HTTPServer(('127.0.0.1', int(os.environ['PORT'])), H).serve_forever()"
make_release broken "$BROKEN" "raise SystemExit('broken on purpose')"
(cd "$HERE/../../backend" && uv export --frozen --no-dev --no-emit-project --format requirements-txt -q) > "$OUT/requirements.txt" \
	|| { echo "uv export failed"; exit 1; }

# variant_release <name> <command>: the good release with <command> run in a copy of it.
variant_release() {
	local src="$OUT/src-$1"
	rm -rf "$src" && cp -a "$OUT/src-good" "$src"
	(cd "$src" && eval "$2")
	mkdir -p "$OUT/$1"
	tar -czf "$OUT/$1/release.tar.gz" -C "$src" backend frontend
}
# deploy <name> <commit sha> [dir]: run the deploy script on that release from [dir]; sets RC and LOG.
deploy() {
	docker cp -q "$OUT/$1/release.tar.gz" "$C:/root/$1.tar.gz"
	LOG="$(x "cd ${3:-/root} && personalwebsite-deploy $2 $(sha256sum "$OUT/$1/release.tar.gz" | cut -d' ' -f1) < /root/$1.tar.gz" 2>&1)"
	RC=$?
}

group_main() {
	start_vm pw-vm-main

	echo "A. First boot, no release published yet"
	local mwlid_pid
	mwlid_pid="$(x 'pgrep -x mwlid_extension')"
	run "$BASE"
	check "exit 0 (got $RC)" '[[ $RC == 0 ]]'
	check "14 files + 2 secrets updated (got $(updated))" '[[ $(updated) == 16 ]]'
	# The restarted manager relaunches its plugin right away; allow it a moment.
	check "guest agent plugin relaunched on the new config" '(for _ in {1..20}; do p="$(x "pgrep -x mwlid_extension")" && [[ -n "$p" && "$p" != "$mwlid_pid" ]] && exit 0; sleep 0.1; done; exit 1)'
	check "legacy guest agent left off" '! x "systemctl is-active -q google-guest-agent"'
	x 'logger -p daemon.info -t mwlid_extension "MWLID credential refresh is not enabled, skipping run"; logger -p daemon.info -t mwlid_extension "Starting extension"'
	check "MWLID's idle notice kept off the console, its other logs not" '(for _ in {1..20}; do x "grep -q \"Starting extension\" /var/log/test-console.log" && exit 0; sleep 0.1; done; exit 1) && ! x "grep -q \"credential refresh\" /var/log/test-console.log"'
	check "nftables installed" 'logged "Installing nftables" && x "command -v nft" >/dev/null'
	check "metadata firewall loaded even before a release" 'x "systemctl is-active -q metadata-firewall && nft list table inet metadata_firewall" >/dev/null'
	check "no published release logged" 'logged "No release published"'
	check "Nginx started during install, as on GCE" '(( $(x "journalctl -u nginx -o cat | grep -c \"^Started nginx.service\"") >= 2 )) && ! logged "policy-rc.d"'
	check "sysctl applied" 'logged "sysctl stub: -p /etc/sysctl.d/99-personalwebsite.conf"'
	check "man-db removed" '[[ "$(x "dpkg-query -W -f=\\\${Status} man-db")" != "install ok installed" ]]'
	check "marker written" 'x "test -f /var/lib/personalwebsite/.provisioned"'
	check "modes and owners" '[[ "$(x "stat -c \"%a %U:%G %n\" /etc/sudoers.d/personalwebsite-deploy /usr/local/sbin/personalwebsite-deploy /etc/nginx/sites-available/default /etc/systemd/system/flaskapp.service /etc/personalwebsite/secrets.env /etc/cloudflared/tunnel.env /var/lib/personalwebsite /opt/personalwebsite/releases")" == "440 root:root /etc/sudoers.d/personalwebsite-deploy
755 root:root /usr/local/sbin/personalwebsite-deploy
644 root:root /etc/nginx/sites-available/default
644 root:root /etc/systemd/system/flaskapp.service
640 root:flaskapp /etc/personalwebsite/secrets.env
600 root:root /etc/cloudflared/tunnel.env
700 flaskapp:flaskapp /var/lib/personalwebsite
755 root:root /opt/personalwebsite/releases" ]]'
	check "files match the rendered contents" 'for f in $(cd "$R/files" && find . -type f); do docker exec "$C" cat "${f#.}" | cmp -s - "$R/files/$f" || exit 1; done'
	check "secrets written" '[[ "$(x "cat /etc/personalwebsite/secrets.env /etc/cloudflared/tunnel.env")" == "SECRET_KEY=fake-flask-secret-v1
TUNNEL_TOKEN=fake-cloudflare-tunnel-token-v1" ]]'
	check "units enabled" '[[ "$(x "systemctl is-enabled metadata-firewall flaskapp nginx cloudflared cloudflared-restart.path" | sort -u)" == enabled ]]'
	check "nginx and the restart watcher active" 'x "systemctl is-active -q nginx cloudflared-restart.path"'
	check "flaskapp skipped until a release exists" '[[ "$(x "systemctl show -p ConditionResult --value flaskapp")" == no ]]'
	check "tunnel stays down until a release exists" '[[ "$(x "systemctl show -p ConditionResult --value cloudflared")" == no ]] && ! x "systemctl is-active -q cloudflared"'
	check "marked ready with no release" '[[ "$(ready_attr)" == none ]]'
	check "nginx serves our config (404, no release yet)" '[[ "$(http_code /)" == 404 ]]'
	check "sudoers valid" 'x "visudo -c" >/dev/null'
	check "no temp files left" '[[ $(leftovers) == 0 ]]'

	echo "B. Rerun, nothing changed"
	local nginx_pid path_inv agent_inv flask_inv before
	nginx_pid="$(x 'systemctl show -p MainPID --value nginx')"
	path_inv="$(invocation cloudflared-restart.path)"
	agent_inv="$(invocation google-guest-agent-manager)"
	mwlid_pid="$(x 'pgrep -x mwlid_extension')"
	run "$BASE"
	check "exit 0 (got $RC)" '[[ $RC == 0 ]]'
	check "nothing updated (got $(updated))" '[[ $(updated) == 0 ]]'
	check "no sysctl reapply" '! logged "sysctl stub"'
	check "nftables not reinstalled" '! logged "Installing nftables"'
	check "nginx untouched" '[[ "$(x "systemctl show -p MainPID --value nginx")" == "$nginx_pid" ]]'
	check "watcher not restarted" '[[ "$(invocation cloudflared-restart.path)" == "$path_inv" ]]'
	check "guest agent and its plugin untouched" '[[ "$(invocation google-guest-agent-manager)" == "$agent_inv" && "$(x "pgrep -x mwlid_extension")" == "$mwlid_pid" ]]'
	check "no unit looks changed on disk" '[[ "$(x "systemctl show -p NeedDaemonReload --value flaskapp metadata-firewall cloudflared cloudflared-restart.path cloudflared-restart.service" | grep . | sort -u)" == no ]]'

	echo "C. Drifted ownership and mode are corrected without counting as changes"
	x 'chmod 600 /etc/systemd/system/flaskapp.service && chown nobody /etc/nginx/api_proxy_params.conf'
	run "$BASE"
	check "exit 0 (got $RC)" '[[ $RC == 0 ]]'
	check "nothing updated (got $(updated))" '[[ $(updated) == 0 ]]'
	check "no unit looks changed on disk" '[[ "$(x "systemctl show -p NeedDaemonReload --value flaskapp")" == no ]]'
	check "mode and owner restored" '[[ "$(x "stat -c \"%a %U\" /etc/systemd/system/flaskapp.service /etc/nginx/api_proxy_params.conf")" == "644 root
644 root" ]]'

	echo "D. Changed unit restarts a running service"
	install_release fake
	x 'ln -sfn /opt/personalwebsite/releases/fake /opt/personalwebsite/current && systemctl start flaskapp'
	flask_inv="$(invocation flaskapp)"
	variant "$BASE" /etc/systemd/system/flaskapp.service "$(cat "$R/files/etc/systemd/system/flaskapp.service")
# changed" "$OUT/unit.sh"
	run "$OUT/unit.sh"
	check "exit 0 (got $RC)" '[[ $RC == 0 ]]'
	check "only the unit updated" '[[ "$(grep "^Updated " <<< "$LOG")" == "Updated /etc/systemd/system/flaskapp.service" ]]'
	check "flaskapp restarted" '[[ "$(invocation flaskapp)" != "$flask_inv" ]] && x "systemctl is-active -q flaskapp"'
	check "daemon reloaded" '[[ "$(x "systemctl show -p NeedDaemonReload --value flaskapp")" == no ]]'
	check "bootstrap skipped (release active)" '! logged "No release published"'
	check "with a release active, the tunnel joins and the VM marks itself ready" 'x "systemctl is-active -q cloudflared" && [[ "$(ready_attr)" == fake ]]'

	echo "E. Rotated secret restarts its service"
	x 'echo v2 > /etc/test/suffix'
	flask_inv="$(invocation flaskapp)"
	run "$OUT/unit.sh"
	check "exit 0 (got $RC)" '[[ $RC == 0 ]]'
	check "both secrets updated" '[[ $(updated) == 2 ]]'
	check "flaskapp restarted" '[[ "$(invocation flaskapp)" != "$flask_inv" ]]'
	check "new secret, same mode" '[[ "$(x "stat -c \"%a %U:%G\" /etc/personalwebsite/secrets.env; cat /etc/personalwebsite/secrets.env")" == "640 root:flaskapp
SECRET_KEY=fake-flask-secret-v2" ]]'

	echo "T. A VM from before the rename swaps flaskapp-firewall for metadata-firewall"
	# Delete with remove_old_firewall in startup.sh.tftpl.
	x 'printf "[Unit]\nBefore=flaskapp.service\n[Service]\nType=oneshot\nRemainAfterExit=yes\nExecStart=/usr/sbin/nft add table inet flaskapp_firewall\nExecStop=/usr/sbin/nft destroy table inet flaskapp_firewall\n" > /etc/systemd/system/flaskapp-firewall.service && touch /etc/nftables.d/flaskapp-firewall.nft'
	x 'sed -i s/metadata-firewall/flaskapp-firewall/ /etc/systemd/system/flaskapp.service && systemctl disable -q metadata-firewall && systemctl daemon-reload && systemctl stop metadata-firewall && systemctl start flaskapp'
	check "set up as an old VM" 'x "systemctl is-active -q flaskapp-firewall && systemctl is-active -q flaskapp && ! systemctl is-active -q metadata-firewall"'
	run "$OUT/unit.sh"
	check "exit 0 (got $RC)" '[[ $RC == 0 ]]'
	check "old unit, rules, and table removed" 'logged "Removed the old flaskapp-firewall" && x "! test -e /etc/systemd/system/flaskapp-firewall.service && ! test -e /etc/nftables.d/flaskapp-firewall.nft && ! nft list table inet flaskapp_firewall" 2>/dev/null && ! x "systemctl is-active -q flaskapp-firewall"'
	check "new firewall enabled and loaded" 'x "systemctl is-enabled -q metadata-firewall && systemctl is-active -q metadata-firewall && nft list table inet metadata_firewall" >/dev/null'
	check "flaskapp still running" 'x "systemctl is-active -q flaskapp"'

	echo "F. Bad Nginx config is rolled back"
	nginx_pid="$(x 'systemctl show -p MainPID --value nginx')"
	variant "$OUT/unit.sh" /etc/nginx/api_proxy_params.conf "proxy_set_header X-Test 1;" "$OUT/params.sh"
	variant "$OUT/params.sh" /etc/nginx/sites-available/default "this is not nginx config;" "$OUT/bad-nginx.sh"
	run "$OUT/bad-nginx.sh"
	check "exit 1 (got $RC)" '[[ $RC == 1 ]]'
	check "error logged" 'logged "ERROR: nginx -t failed"'
	check "both files restored" 'docker exec "$C" cat /etc/nginx/sites-available/default | cmp -s - "$R/files/etc/nginx/sites-available/default" && docker exec "$C" cat /etc/nginx/api_proxy_params.conf | cmp -s - "$R/files/etc/nginx/api_proxy_params.conf"'
	check "nginx still running the old config" '[[ "$(x "systemctl show -p MainPID --value nginx")" == "$nginx_pid" ]] && x "nginx -t" 2>/dev/null && [[ "$(http_code /api/health/)" == 200 ]]'
	check "no temp files left" '[[ $(leftovers) == 0 ]]'

	echo "G. Bad sudoers rule never goes live"
	variant "$OUT/unit.sh" /etc/sudoers.d/personalwebsite-deploy "this is not sudoers" "$OUT/bad-sudoers.sh"
	before="$(x 'cat /etc/sudoers.d/personalwebsite-deploy')"
	run "$OUT/bad-sudoers.sh"
	check "exit 1 (got $RC)" '[[ $RC == 1 ]]'
	check "error logged" 'logged "ERROR: invalid sudoers rule"'
	check "rule unchanged" '[[ "$(x "cat /etc/sudoers.d/personalwebsite-deploy")" == "$before" ]]'
	check "sudo still works" 'x "sudo -n true"'
	check "no temp files left" '[[ $(leftovers) == 0 ]]'

	echo "H. gcloud failure keeps the old secrets"
	x 'touch /etc/test/fail'
	run "$OUT/unit.sh"
	x 'rm -f /etc/test/fail'
	check "script fails (got $RC)" '[[ $RC != 0 ]]'
	check "secrets untouched" '[[ "$(x "cat /etc/personalwebsite/secrets.env /etc/cloudflared/tunnel.env")" == "SECRET_KEY=fake-flask-secret-v2
TUNNEL_TOKEN=fake-cloudflare-tunnel-token-v2" ]]'

	echo "J. Deploy script's health check passes on our Nginx config"
	install_release "$SHA"
	local out
	out="$(x "personalwebsite-deploy --rollback $SHA" 2>&1)"
	RC=$?
	check "exit 0 (got $RC)" '[[ $RC == 0 ]]'
	check "now serving" 'grep -q "Now serving $SHA" <<< "$out"'

	echo "K. ...and fails on a default-style site that answers / with 200"
	x 'printf "server {\n\tlisten 127.0.0.1:80 default_server;\n\troot /var/www/html;\n\tindex index.nginx-debian.html;\n}\n" > /etc/nginx/sites-available/default && systemctl reload nginx'
	check "/ still answers 200" '[[ "$(http_code /)" == 200 ]]'
	out="$(x "personalwebsite-deploy --rollback $SHA" 2>&1)"
	RC=$?
	check "health check fails (got $RC)" '[[ $RC == 1 ]] && grep -q "failed its health check" <<< "$out"'

	echo "I. Back to the real script"
	run "$BASE"
	check "exit 0 (got $RC)" '[[ $RC == 0 ]]'
	check "only the unit and Nginx site reverted" '[[ "$(grep "^Updated " <<< "$LOG")" == "Updated /etc/nginx/sites-available/default
Updated /etc/systemd/system/flaskapp.service" ]]'
	check "our Nginx config is live again" '[[ "$(http_code /api/health/)" == 200 ]]'
	check "marked ready with the active release" '[[ "$(ready_attr)" == "$SHA" ]]'
	check "log file kept every run" '[[ "$(x "grep -c \"Startup Script Begin\" /var/log/startup-script.log")" == 10 ]]'
}

group_swap() {
	start_vm pw-vm-swap
	publish good
	echo "L. New VM in a swap: installs the published release, then joins the tunnel"
	run "$BASE"
	check "exit 0 (got $RC)" '[[ $RC == 0 ]]'
	check "installs the published release" 'logged "Now serving $GOOD"'
	check "serves it through Nginx" '[[ "$(http_code /api/health/)" == 200 ]]'
	check "sends the build's .gz for assets" '[[ "$(x "curl -s --compressed -H \"Via: 1.1 test\" http://127.0.0.1/assets/app.js")" == precompressed ]]'
	local timing='curl -s -o /dev/null -w "%header{server-timing}" http://127.0.0.1'
	check "Server-Timing names the edge from CF-Ray" '[[ "$(x "$timing/assets/app.js -H \"CF-Ray: a6988c6f7d73eabc-ORD\"")" =~ ^nginx\;dur=[0-9]+,\ served\;desc=\"[0-9]+\.[0-9]{3}\",\ edge\;desc=\"a6988c6f7d73eabc-ORD\"$ ]]'
	check "Server-Timing leaves out the edge without CF-Ray" '[[ "$(x "$timing/api/health/")" =~ ^nginx\;dur=[0-9]+,\ served\;desc=\"[0-9.]+\"$ ]]'
	check "joins the tunnel only after the app is up" '(( $(started_at cloudflared) > $(started_at flaskapp) && $(started_at flaskapp) > 0 ))'
	check "marks itself ready with the release" '[[ "$(ready_attr)" == "$GOOD" ]]'

	echo "N. Only root can reach the metadata server over HTTP"
	# A stand-in on the real address, on port 80 and on 53 (DNS, which must stay open).
	x 'ip addr add 169.254.169.254/32 dev lo'
	docker exec -d "$C" python3 -m http.server --bind 169.254.169.254 80
	docker exec -d "$C" python3 -m http.server --bind 169.254.169.254 53
	local metadata='curl -s -o /dev/null -w %{http_code} --max-time 5 http://169.254.169.254'
	x "for _ in \$(seq 1 20); do $metadata/ | grep -q 200 && $metadata:53/ | grep -q 200 && exit; sleep 0.5; done"
	check "root still reaches it" '[[ "$(x "$metadata/")" == 200 ]]'
	check "flaskapp is refused" '[[ "$(x "runuser -u flaskapp -- $metadata/")" == 000 ]]'
	check "other users are refused" '[[ "$(x "runuser -u nobody -- $metadata/")" == 000 ]]'
	check "DynamicUser services (cloudflared) are refused" '[[ "$(x "systemd-run -q --wait --pipe -p DynamicUser=yes $metadata/")" == 000 ]]'
	check "flaskapp still reaches port 53" '[[ "$(x "runuser -u flaskapp -- $metadata:53/")" == 200 ]]'
	x 'systemctl stop metadata-firewall'
	check "stopping the firewall stops flaskapp" '! x "systemctl is-active -q flaskapp"'
	x 'systemctl start flaskapp'
	check "starting flaskapp brings the firewall back" 'x "systemctl is-active -q metadata-firewall" && [[ "$(x "runuser -u flaskapp -- $metadata/")" == 000 ]]'

	echo "P. Concurrent uploads are capped per visitor and in total"
	x 'head -c 1000000 /dev/zero > /tmp/body'
	slow_upload 198.51.100.1
	slow_upload 198.51.100.1
	sleep 2
	check "a visitor's third upload gets 429" '[[ "$(upload_code 198.51.100.1)" == 429 ]]'
	check "another visitor's goes through" '[[ "$(upload_code 198.51.100.2)" == 501 ]]'
	for ip in 3 4 5 6; do slow_upload "198.51.100.$ip"; done
	sleep 2
	check "a seventh upload in total gets 429" '[[ "$(upload_code 198.51.100.7)" == 429 ]]'
	x 'pkill -x curl'
	sleep 1
	check "the slots free up once they end" '[[ "$(upload_code 198.51.100.1)" == 501 ]]'

	echo "S. IPv6 visitors share their /64's limits, by Cf-Pseudo-IPv4"
	slow_upload 2001:db8::1 240.1.2.3
	slow_upload 2001:db8::2 240.1.2.3
	sleep 2
	check "a third upload from the same /64 gets 429" '[[ "$(upload_code 2001:db8::3 240.1.2.3)" == 429 ]]'
	check "another /64's goes through" '[[ "$(upload_code 2001:db8:0:1::1 240.4.5.6)" == 501 ]]'
	check "an IPv4 visitor can't claim that /64's key" '[[ "$(upload_code 198.51.100.1 240.1.2.3)" == 501 ]]'
	check "without the header, IPv6 falls back to the full address" '[[ "$(upload_code 2001:db8::3)" == 501 ]]'
	check "a non-Class-E header is ignored" '[[ "$(upload_code 2001:db8::3 10.1.2.3)" == 501 ]]'
	x 'pkill -x curl'
	sleep 1

	echo "R. Concurrent downloads are capped per visitor and in total"
	slow_download 198.51.100.1
	slow_download 198.51.100.1
	sleep 2
	check "a visitor's third download gets 429" '[[ "$(download_code 198.51.100.1)" == 429 ]]'
	check "another visitor's goes through" '[[ "$(download_code 198.51.100.2)" == 200 ]]'
	for ip in 3 4 5 6; do slow_download "198.51.100.$ip"; done
	sleep 2
	check "a seventh download in total gets 429" '[[ "$(download_code 198.51.100.7)" == 429 ]]'
	x 'pkill -x curl'
	sleep 1
	check "the slots free up once they end" '[[ "$(download_code 198.51.100.1)" == 200 ]]'
}

group_broken() {
	start_vm pw-vm-broken
	publish broken
	echo "O. New VM in a swap whose release fails its health check"
	run "$BASE"
	check "script fails (got $RC)" '[[ $RC != 0 ]]'
	check "release failed its health check" 'logged "Release $BROKEN failed its health check"'
	check "no release left active" '! x "test -e /opt/personalwebsite/current"'
	check "never joined the tunnel" '[[ "$(started_at cloudflared)" == 0 ]]'
	check "not marked ready" '[[ -z "$(ready_attr)" ]] && logged "no release is active"'
	x 'systemctl start cloudflared'
	check "a reboot wouldn't join it either" '[[ "$(x "systemctl show -p ConditionResult --value cloudflared")" == no ]]'

	echo "Q. Deploy script refuses tarballs that could run code as root"
	local name sha=3333333333333333333333333333333333333330 n=0
	local -A setups=(
		[symlink]='ln -s /etc/shadow frontend/dist/leak'
		[fifo]='mkfifo backend/fifo'
		[venv]='mkdir -p backend/.venv/lib/python3.13/site-packages && echo "import os; os.system(\"touch /pwned\")" > backend/.venv/lib/python3.13/site-packages/x.pth'
		[pip-option]='printf "%s\n" "--no-binary :all:" > backend/requirements.txt'
		[direct-ref]='printf "%s\n" "flask @ https://example.com/flask.whl" > backend/requirements.txt'
	)
	local -A errors=([symlink]='other than regular files' [fifo]='other than regular files' [venv]='contains backend/.venv' [pip-option]='requirements.txt has lines' [direct-ref]='requirements.txt has lines')
	for name in "${!setups[@]}"; do
		sha="${sha%?}$((++n))"
		variant_release "$name" "${setups[$name]}"
		deploy "$name" "$sha"
		check "$name: refused (got $RC)" '[[ $RC == 1 ]] && grep -q "${errors[$name]}" <<< "$LOG"'
		check "$name: nothing left behind" '! x "test -e /opt/personalwebsite/releases/$sha || test -e /pwned"'
	done

	# A real `uv export` (pip installs it from PyPI), plus a setuid file, deployed from a
	# directory with a planted `venv` module that `python -m venv` would import.
	sha=4444444444444444444444444444444444444444
	variant_release real "cp '$OUT/requirements.txt' backend/requirements.txt && chmod 4755 frontend/dist/index.html"
	x 'mkdir -p /tmp/cwd/venv && touch /tmp/cwd/venv/__init__.py && echo "open(\"/pwned\", \"w\")" > /tmp/cwd/venv/__main__.py'
	deploy real "$sha" /tmp/cwd
	check "real requirements deploy (got $RC)" '[[ $RC == 0 ]] && grep -q "Now serving $sha" <<< "$LOG"'
	check "Flask installed in the venv" 'x "/opt/personalwebsite/current/backend/.venv/bin/python3 -c \"import flask\""'
	check "planted module in the caller's directory not run" '! x "test -e /pwned"'
	check "setuid bit stripped" '[[ "$(x "stat -c %a /opt/personalwebsite/current/frontend/dist/index.html")" == 755 ]]'

	echo "U. The real backend works inside flaskapp's sandbox"
	# What a swap's readiness check doesn't reach: writes to data_path and the outbound fetch.
	sha=5555555555555555555555555555555555555555
	local backend="$HERE/../../backend"
	variant_release app "cp '$OUT/requirements.txt' backend/requirements.txt && cp '$backend/main.py' backend/ && cp -r '$backend/app' backend/ && find backend/app -name __pycache__ -prune -exec rm -rf {} +"
	deploy app "$sha"
	check "real backend deploys (got $RC)" '[[ $RC == 0 ]] && grep -q "Now serving $sha" <<< "$LOG"'
	local api='http://127.0.0.1/api' tok
	tok="$(printf %043d 0)"
	x "cd /opt/personalwebsite/current/backend && .venv/bin/python3 -c 'import os; from app.fileshare import _ciphertext_size; open(\"/tmp/ct\", \"wb\").write(os.urandom(_ciphertext_size(5)))'"
	local id
	id="$(x "curl -s -F file=@/tmp/ct -F token=$tok -F salt=$(printf %022d 0) -F encryptedName=$(printf %0363d 0) $api/fileshare/upload/" | python3 -c 'import json, sys; print(json.load(sys.stdin)["id"])' 2>/dev/null)"
	check "file-share upload stored" '[[ -n "$id" ]]'
	check "payloads are private to flaskapp (UMask)" '[[ "$(x "stat -c \"%a %U\" /var/lib/personalwebsite/fileshare/* | sort -u | grep -v ^700")" == "600 flaskapp" ]]'
	check "file-share download returns the same bytes" 'x "curl -s -d token=$tok -d id=$id $api/fileshare/access/ | cmp -s - /tmp/ct"'
	check "message board post accepted" '[[ "$(x "curl -s -o /dev/null -w %{http_code} -H \"Content-Type: application/json\" -d \"{\\\"text\\\": \\\"hi\\\"}\" $api/messageboard/messages/")" == 201 ]]'
	# Fetches status.josephcicalese.com: DNS and outbound HTTPS under RestrictAddressFamilies.
	check "uptime fetched from the status page" 'x "curl -s $api/site-info/" | python3 -c "import json, sys; sys.exit(json.load(sys.stdin)[\"uptime\"] is None)"'
	# Two headers, one from each: curl's %header{} would show only the first.
	check "Server-Timing carries Flask's metric and Nginx's" '[[ "$(x "curl -s -D - -o /dev/null $api/health/" | grep -ciE "^server-timing: (app|nginx);dur=")" == 2 ]]'
	check "no errors in flaskapp's log" '! x "journalctl -u flaskapp -o cat | grep -iE \"traceback|error|denied\""'
	x 'systemd-analyze security flaskapp --no-pager | tail -1'
}

group_tunnel() {
	start_vm pw-vm-tunnel
	# The real cloudflared, with a well-formed token for a tunnel that doesn't exist.
	x 'rm /etc/systemd/system/cloudflared.service.d/fake.conf && systemctl daemon-reload'
	x "printf '{\"a\":\"%s\",\"t\":\"00000000-0000-0000-0000-000000000000\",\"s\":\"%s\"}' \$(head -c 16 /dev/urandom | od -An -tx1 | tr -d ' \n') \$(head -c 32 /dev/urandom | base64 -w0) | base64 -w0 > /etc/test/tunnel-token"
	publish good
	echo "M. New VM whose tunnel can't connect (the real cloudflared)"
	run "$BASE"
	check "script fails (got $RC)" '[[ $RC != 0 ]]'
	check "release serves locally" 'logged "Now serving $GOOD"'
	check "the real cloudflared's /ready says not connected" '[[ "$(x "curl -s -o /dev/null -w %{http_code} http://127.0.0.1:20241/ready")" == 503 ]]'
	# Cloudflare's answer about the made-up tunnel, so the sandbox let it resolve and connect.
	check "it reached Cloudflare's edge through its sandbox" 'x "journalctl -u cloudflared -o cat" | grep -q "Failed to get tunnel"'
	check "not marked ready" '[[ -z "$(ready_attr)" ]] && logged "connected after 2 minutes"'
}

docker build -q -t "$IMAGE" "$HERE/image" >/dev/null || { echo "docker build failed"; exit 1; }
echo "Running ${#GROUPS_[@]} VMs in parallel (about 4 minutes)..."
for group in "${GROUPS_[@]}"; do
	("group_$group"; echo "$FAILS" > "$OUT/$group.fails") > "$OUT/$group.log" 2>&1 &
done
wait
total=0
for group in "${GROUPS_[@]}"; do
	cat "$OUT/$group.log"
	total=$((total + $(cat "$OUT/$group.fails" 2>/dev/null || echo 1)))
done
FAILS=$total
finish
