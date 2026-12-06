#!/bin/sh
# Test runner. In sandboxed environments that terminate outbound TLS through
# a local proxy (e.g. E2B), Node needs the proxy CA to call api.github.com.
# On normal machines/CI this file does not exist and nothing changes.
if [ -f /usr/local/share/ca-certificates/e2b-ca.crt ]; then
  export NODE_EXTRA_CA_CERTS="${NODE_EXTRA_CA_CERTS:-/usr/local/share/ca-certificates/e2b-ca.crt}"
fi
exec pnpm exec vitest run "$@"
