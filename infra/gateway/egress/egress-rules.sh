#!/usr/bin/env bash
# Egress rules for the cloud gateway (plan 09, HLD section 6 "Destination guard", step 7). Defence in depth: the app
# guard already refuses these ranges, and this makes the network refuse them even if the app guard has a bug.
#
# Applies to Docker on a Linux host. Run as root:   ./egress-rules.sh apply | remove
# NOT VERIFIED in this repository's CI or on the author's machine (no firewall available). Run egress-test.sh on the
# real host and read the result before relying on it. Managed platforms (Azure Firewall, security groups) need the same
# rule set written in their own language; the range list below is the contract.
set -euo pipefail

SUBNET="${GATEWAY_SUBNET:-172.30.50.0/24}"
BRIDGE_IP="${GATEWAY_BRIDGE_IP:-172.30.50.1}"
CHAIN="BHRAMASTRA_GATEWAY_EGRESS"

# Same list as docs/Workbench/03-architecture-hld.md section 6 (IPv4), plus the metadata address.
BLOCKED_V4=(
  0.0.0.0/8 10.0.0.0/8 100.64.0.0/10 127.0.0.0/8 169.254.0.0/16 172.16.0.0/12 192.0.0.0/24 192.0.2.0/24
  192.168.0.0/16 198.18.0.0/15 198.51.100.0/24 203.0.113.0/24 224.0.0.0/4 240.0.0.0/4
)
# IPv6 is not routed to the gateway network (Docker's default). If you enable it, mirror the HLD list with ip6tables:
# ::1/128 fc00::/7 fe80::/10 ff00::/8 64:ff9b::/96 2001:db8::/32 and fd00:ec2::254/128.

apply() {
  iptables -N "$CHAIN" 2>/dev/null || iptables -F "$CHAIN"
  iptables -A "$CHAIN" -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
  for range in "${BLOCKED_V4[@]}"; do
    iptables -A "$CHAIN" -d "$range" -j DROP
  done
  iptables -A "$CHAIN" -j ACCEPT
  # Traffic leaving the gateway network goes through our chain (DOCKER-USER runs before Docker's own rules).
  iptables -C DOCKER-USER -s "$SUBNET" -j "$CHAIN" 2>/dev/null || iptables -I DOCKER-USER 1 -s "$SUBNET" -j "$CHAIN"
  # Traffic from the container to the host itself (the bridge address and the host's other addresses) does not pass
  # DOCKER-USER; it arrives on INPUT. Drop everything from the subnet except replies.
  iptables -C INPUT -s "$SUBNET" -j DROP 2>/dev/null || iptables -I INPUT 1 -s "$SUBNET" -m conntrack ! --ctstate ESTABLISHED,RELATED -j DROP
  echo "egress rules applied for $SUBNET (bridge $BRIDGE_IP)"
}

remove() {
  iptables -D DOCKER-USER -s "$SUBNET" -j "$CHAIN" 2>/dev/null || true
  iptables -D INPUT -s "$SUBNET" -m conntrack ! --ctstate ESTABLISHED,RELATED -j DROP 2>/dev/null || true
  iptables -F "$CHAIN" 2>/dev/null || true
  iptables -X "$CHAIN" 2>/dev/null || true
  echo "egress rules removed"
}

case "${1:-}" in
  apply) apply ;;
  remove) remove ;;
  *) echo "usage: $0 apply|remove" >&2; exit 2 ;;
esac
