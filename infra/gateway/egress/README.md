# Gateway egress rule

The cloud gateway sends requests for people to public hosts only. The app already refuses private addresses (the
destination guard, `packages/api-core/src/destinationGuard.ts`). This folder is the **second line**: the network drops
the same ranges, so a bug in the guard cannot reach private services or the cloud metadata endpoint.

| File | What it is |
| --- | --- |
| `egress-rules.sh` | `iptables` rules for Docker on Linux: `apply` or `remove`. Drops the HLD list plus the metadata address, and the host itself |
| `egress-test.sh` | Test skeleton: a probe container on the gateway network must fail to reach each private target and still reach the internet |

Rules that must hold on any platform, not only Docker:

1. Deny `0.0.0.0/8, 10.0.0.0/8, 100.64.0.0/10, 127.0.0.0/8, 169.254.0.0/16, 172.16.0.0/12, 192.0.0.0/24, 192.0.2.0/24,
   192.168.0.0/16, 198.18.0.0/15, 198.51.100.0/24, 203.0.113.0/24, 224.0.0.0/4, 240.0.0.0/4` and the IPv6 equivalents.
2. Deny the host the container runs on, including its bridge address.
3. Give the container public DNS resolvers only (`dns:` in `compose.yaml`), so it cannot ask a private resolver.
4. No `HTTP_PROXY`, `HTTPS_PROXY` or `NO_PROXY` in the environment.

**Status: written, not verified.** It was not run on a host with a firewall. Run `egress-test.sh` on the real host and
store the output before the cloud runner is turned on for anyone ([Deployment and operations, section 10](../../../docs/Workbench/08-deployment-and-operations.md)).
