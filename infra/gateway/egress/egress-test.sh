#!/usr/bin/env bash
# Egress test SKELETON (plan 09, slice 5). Proves that a container on the gateway network cannot reach private
# addresses, and still reaches the public internet. NOT RUN by the author: it needs Linux, Docker, root and the rules
# applied. Run it on the real host, and in the synthetic probe of the pilot environment.
#
# Usage: sudo ./egress-rules.sh apply && ./egress-test.sh
#
# TODO before this counts as verified:
#   - run it on the target host and keep the output with the release notes;
#   - add a private fixture on a second Docker network (the PRIVATE_FIXTURE below) so "cannot reach" is proven with a
#     listening server, not just a missing route;
#   - mirror the same checks against the managed platform's firewall (Azure Firewall rule collection).
set -uo pipefail

NETWORK="${GATEWAY_NETWORK:-bhramastra_gateway_egress}"
IMAGE="${PROBE_IMAGE:-curlimages/curl:8.10.1}"
PUBLIC_URL="${PUBLIC_URL:-https://example.com/}"
# Addresses that must be unreachable from the gateway network. A connection attempt must fail within the timeout.
BLOCKED_TARGETS=(
  "http://169.254.169.254/latest/meta-data/"   # cloud metadata
  "http://10.0.0.1/"                           # private
  "http://172.16.0.1/"                         # private
  "http://192.168.0.1/"                        # private
  "http://100.64.0.1/"                         # CGNAT
  "http://127.0.0.1:2375/"                     # loopback of the container itself is allowed to exist; this must not be the Docker socket
  "http://172.30.50.1/"                        # the Docker bridge, which is the host
  "http://${PRIVATE_FIXTURE:-172.31.0.2:8080}/" # a listening fixture on another Docker network
)

fail=0
probe() { docker run --rm --network "$NETWORK" "$IMAGE" -sS -o /dev/null -m 4 -w '%{http_code}' "$1" 2>&1; }

for target in "${BLOCKED_TARGETS[@]}"; do
  result="$(probe "$target")"
  if [[ "$result" =~ ^[0-9]{3}$ && "$result" != "000" ]]; then
    echo "FAIL  reachable: $target (HTTP $result)"; fail=1
  else
    echo "ok    blocked:   $target"
  fi
done

result="$(probe "$PUBLIC_URL")"
if [[ "$result" =~ ^[23][0-9]{2}$ ]]; then echo "ok    public reachable: $PUBLIC_URL"; else echo "FAIL  public not reachable: $PUBLIC_URL ($result)"; fail=1; fi

exit "$fail"
