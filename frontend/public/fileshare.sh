#!/bin/sh
# Downloads and decrypts the File Share files under an access key, with only curl and openssl:
#   curl -fsSL https://josephcicalese.com/fileshare.sh | sh
# Prompts for the key (or reads FILESHARE_KEY) and saves the files in the current directory.
#
# Implements format v2 from frontend/src/lib/fileshare/crypto.ts; see UTILITIES.md#file-share.
# Other users on a machine can read every process's arguments, so no secret is ever one: secrets
# stay in shell variables and reach openssl and curl through stdin or the environment.
# GCM tags aren't checked, since the openssl CLI can't; a wrong key is still caught, by the lookup.

set -eu

BASE_URL=${FILESHARE_URL:-https://josephcicalese.com}
KDF_SALT=6a632d66732d7632 # "jc-fs-v2"
AES_KEY_SALT=6a632d66732d6b32 # "jc-fs-k2"
KDF_ITERATIONS=600000
CHUNK_BYTES=1048576
TAG_BYTES=16

die() {
	printf 'fileshare: %s\n' "$*" >&2
	exit 1
}

cleanup() {
	if [ -n "${tty_state-}" ]; then
		stty "$tty_state" </dev/tty 2>/dev/null || :
	fi
	if [ -n "${tmp-}" ]; then
		rm -rf "$tmp"
	fi
}

# Bytes from hex. printf is a shell builtin, so the bytes never show up in a process's arguments.
from_hex() {
	h=$1 fmt=
	while [ -n "$h" ]; do
		v=$((0x${h%"${h#??}"}))
		fmt="$fmt\\$((v / 64))$((v / 8 % 8))$((v % 8))"
		h=${h#??}
	done
	# shellcheck disable=SC2059 # the format is only the escapes built above
	printf "$fmt"
}

to_hex() {
	od -An -v -tx1 | tr -d ' \n'
}

# A key (up to 64 bytes) zero-padded to SHA-256's 64-byte block and XORed with `pad`, as bytes.
key_block() {
	k=$1 i=0 fmt=
	while [ $i -lt 64 ]; do
		v=$2
		if [ -n "$k" ]; then
			v=$((0x${k%"${k#??}"} ^ $2))
			k=${k#??}
		fi
		fmt="$fmt\\$((v / 64))$((v / 8 % 8))$((v % 8))"
		i=$((i + 1))
	done
	# shellcheck disable=SC2059 # the format is only the escapes built above
	printf "$fmt"
}

sha256_hex() {
	openssl dgst -sha256 -r | cut -c1-64
}

# HMAC-SHA256 built from plain SHA-256 (RFC 2104), since `openssl mac` only takes its key as an argument.
hmac() {
	inner=$({ key_block "$1" 54; from_hex "$2"; } | sha256_hex)
	{ key_block "$1" 92; from_hex "$inner"; } | sha256_hex
}

# 32 bytes of HKDF-SHA256 (RFC 5869): $1 input key, $2 salt, $3 info, all hex.
hkdf() {
	prk=$(hmac "$2" "$1")
	hmac "$prk" "${3}01"
}

ascii_hex() {
	printf %s "$1" | to_hex
}

b64url_to_hex() {
	b=$(printf %s "$1" | tr -- '-_' '+/')
	case $((${#b} % 4)) in
	2) b="$b==" ;;
	3) b="$b=" ;;
	esac
	printf '%s\n' "$b" | openssl base64 -d -A | to_hex
}

# AES-256-CTR from a file secret (hex): the AES key is PBKDF2(secret, AES_KEY_SALT, 1), which
# `enc -pass env:` derives itself. A GCM payload decrypts as CTR from the nonce's counter 2.
aes_ctr() {
	FILESHARE_SECRET=$1 openssl enc -d -aes-256-ctr -pbkdf2 -iter 1 -md sha256 -S "$AES_KEY_SALT" \
		-pass env:FILESHARE_SECRET -iv "${2}00000002" -in "$3" -out "$4"
}

read_key() {
	if [ -n "${FILESHARE_KEY-}" ]; then
		key=$FILESHARE_KEY
		unset FILESHARE_KEY
	else
		# A subshell, since a failed redirection on a builtin would end the whole script.
		(: </dev/tty) 2>/dev/null || die 'No terminal to ask for the key on; set FILESHARE_KEY instead.'
		printf 'Access key: ' >/dev/tty
		tty_state=$(stty -g </dev/tty)
		stty -echo </dev/tty
		IFS= read -r key </dev/tty || key=
		stty "$tty_state" </dev/tty
		tty_state=
		printf '\n' >/dev/tty
	fi
	# Trimmed like the page does. The page also NFC-normalizes, which sh can't.
	key=${key#"${key%%[![:space:]]*}"}
	key=${key%"${key##*[![:space:]]}"}
	[ -n "$key" ] || die 'No access key given.'
}

# POSTs the token (sent on stdin) plus any extra curl arguments; sets `status`.
api() {
	path=$1 out=$2
	shift 2
	status=$(printf %s "$token" | curl -sS -o "$out" -w '%{http_code}' -F 'token=<-' "$@" "$BASE_URL$path") ||
		die "Couldn't reach $BASE_URL."
}

# The server's error message, without anything that could drive the terminal.
api_error() {
	msg=$(tr -d '\r\n' <"$1" 2>/dev/null | sed -n 's/.*"error": *"\([^"]*\)".*/\1/p' | tr -d '\000-\037\177')
	printf '%s' "${msg:-HTTP $status}"
}

json_field() {
	printf '%s\n' "$1" | sed -n "s/.*\"$2\": *\"\\{0,1\\}\\([A-Za-z0-9_-]*\\).*/\\1/p"
}

encrypted_size() {
	chunks=$((($1 + CHUNK_BYTES - 1) / CHUNK_BYTES))
	[ "$chunks" -gt 0 ] || chunks=1
	echo $(($1 + chunks * TAG_BYTES))
}

human_size() {
	awk -v b="$1" 'BEGIN {
		split("B KB MB GB", u); i = 1
		while (b >= 1000 && i < 4) { b /= 1000; i++ }
		printf(i == 1 ? "%d %s" : "%.1f %s", b, u[i])
	}'
}

# A safe name in the current directory: the uploader's page cleans names, but it may not be this
# site's page. Drops directories, control characters, and bidi and zero-width marks.
clean_name() {
	n=$(dd if="$1" bs=1 skip=1 count="$2" 2>/dev/null | tr -d '\000-\037\177' |
		LC_ALL=C sed -e "s/$(printf '\342\200')[$(printf '\213-\217\252-\256')]//g" \
			-e "s/$(printf '\342\201')[$(printf '\246-\251')]//g" -e "s/$(printf '\357\273\277')//g")
	n=${n##*/}
	n=${n##*\\}
	n=${n#"${n%%[![:space:]]*}"}
	n=${n%"${n##*[![:space:]]}"}
	case $n in '' | . | ..) n=download ;; esac
	printf '%s' "$n"
}

# `name`, or `stem (2).ext` and so on if that's taken.
unused_name() {
	[ -e "$1" ] || [ -L "$1" ] || {
		printf '%s' "$1"
		return
	}
	stem=${1%.*} ext=
	case $stem in *[!.]*) ext=${1#"$stem"} ;; *) stem=$1 ;; esac
	i=2
	while [ -e "$stem ($i)$ext" ] || [ -L "$stem ($i)$ext" ]; do
		i=$((i + 1))
	done
	printf '%s' "$stem ($i)$ext"
}

decrypt_name() {
	from_hex "$(b64url_to_hex "$1")" >"$tmp/name.enc"
	aes_ctr "$(hkdf "$master" "$salt_hex" "$(ascii_hex name)")" 000000000000000000000000 \
		"$tmp/name.enc" "$tmp/name.bin"
	len=$(od -An -tu1 -N1 "$tmp/name.bin" | tr -d ' ')
	clean_name "$tmp/name.bin" "$len"
}

# Each chunk has its own nonce: the chunk index, then a last-chunk flag.
decrypt_content() {
	secret=$(hkdf "$master" "$salt_hex" "$(ascii_hex content)")
	block=$((CHUNK_BYTES + TAG_BYTES))
	# sh has no locals; names here mustn't collide with main's (like `size`).
	ct_size=$(($(wc -c <"$1")))
	count=$(((ct_size + block - 1) / block))
	: >"$2"
	i=0
	while [ $i -lt "$count" ]; do
		last=0 len=$CHUNK_BYTES
		if [ $((i + 1)) -eq "$count" ]; then
			last=1 len=$((ct_size - i * block - TAG_BYTES))
		fi
		dd if="$1" of="$tmp/chunk" bs=$block skip=$i count=1 2>/dev/null
		aes_ctr "$secret" "000000$(printf %016x $i)0$last" "$tmp/chunk" "$tmp/chunk.out"
		if [ "$len" -gt 0 ]; then
			dd if="$tmp/chunk.out" bs="$len" count=1 2>/dev/null >>"$2"
		fi
		i=$((i + 1))
	done
}

main() {
	[ $# -eq 0 ] || die 'Run it without arguments; it asks for the key, since arguments are visible to other users.'
	for tool in curl openssl od dd awk; do
		command -v "$tool" >/dev/null 2>&1 || die "Needs $tool."
	done

	umask 077
	trap cleanup EXIT
	trap 'exit 130' INT TERM HUP
	read_key

	printf 'Deriving the key...\n' >&2
	master=$(printf '%s\n' "$key" | openssl enc -aes-256-ctr -pbkdf2 -iter "$KDF_ITERATIONS" -md sha256 \
		-S "$KDF_SALT" -pass stdin -P | sed -n 's/^key=//p' | tr 'A-F' 'a-f')
	[ ${#master} -eq 64 ] || die 'openssl failed to derive the key (needs OpenSSL 1.1.1 or later).'
	key=
	token_hex=$(hkdf "$master" '' "$(ascii_hex lookup)")
	token=$(from_hex "$token_hex" | openssl base64 -A | tr '+/' '-_' | tr -d '=')

	# Next to where the files end up, so moving them there doesn't copy plaintext across filesystems.
	tmp=$(mktemp -d ./.fileshare.XXXXXX)

	api /api/fileshare/list/ "$tmp/list.json"
	case $status in
	200) ;;
	404) die 'No files found for that key: it may be wrong, or the files expired.' ;;
	*) die "Listing failed: $(api_error "$tmp/list.json")" ;;
	esac

	# One record per line, whether or not the JSON is pretty-printed (Flask does in debug mode).
	tr -d '\r\n' <"$tmp/list.json" | tr '{' '\n' | grep '"id"' >"$tmp/records" || die 'Unexpected response from the server.'
	failed=0
	while IFS= read -r record <&3; do
		id=$(json_field "$record" id)
		salt=$(json_field "$record" salt)
		encrypted_name=$(json_field "$record" encryptedName)
		size=$(printf '%s\n' "$record" | sed -n 's/.*"sizeBytes": *\([0-9]*\).*/\1/p')
		if [ ${#id} -ne 32 ] || [ ${#salt} -ne 22 ] || [ ${#encrypted_name} -ne 363 ] || [ -z "$size" ]; then
			die 'Unexpected response from the server.'
		fi
		salt_hex=$(b64url_to_hex "$salt")
		name=$(decrypt_name "$encrypted_name")

		api /api/fileshare/access/ "$tmp/body" --form-string "id=$id"
		if [ "$status" != 200 ]; then
			printf 'fileshare: %s: %s\n' "$name" "$(api_error "$tmp/body")" >&2
			failed=$((failed + 1))
			continue
		fi
		if [ "$(($(wc -c <"$tmp/body")))" -ne "$(encrypted_size "$size")" ]; then
			printf 'fileshare: %s: download was incomplete\n' "$name" >&2
			failed=$((failed + 1))
			continue
		fi
		decrypt_content "$tmp/body" "$tmp/plain"
		target=$(unused_name "$name")
		mv -- "$tmp/plain" "./$target"
		printf 'saved %s (%s)\n' "$target" "$(human_size "$size")"
	done 3<"$tmp/records"
	[ "$failed" -eq 0 ] || exit 1
}

main "$@"
