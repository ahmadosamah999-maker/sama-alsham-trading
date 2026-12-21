#!/usr/bin/env bash
# Fails if any tracked file looks like it holds a real secret (the repository is public).
# Patterns: Groq keys, Google API keys, Telegram bot tokens, JWTs, private keys, Supabase
# service keys. The fake test key "test-only-secret-..." is allowed.
set -euo pipefail
pattern='gsk_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{35}|[0-9]{8,10}:AA[A-Za-z0-9_-]{33}|eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|sb_secret_[A-Za-z0-9_-]{20,}'
if git ls-files -z | xargs -0 grep -nIE "$pattern" -- 2>/dev/null; then
	echo "::error::A file above looks like it holds a secret. Remove it and rotate the key."
	exit 1
fi
echo "No secrets found in $(git ls-files | wc -l) tracked files."
