# 00: Organization & Contracts

This chapter defines the responsibility of the node sidecar, its position between the cluster and the application, the filesystem contract, and the identifiers shared with the edge worker.

---

## 0.1 Responsibility

```mermaid
flowchart LR
    Edge["Edge Worker"] -->|"HTTPS with origin proof"| Ingress["Ingress Proxy 8080"]
    Ingress --> App["Application Upstream"]
    App --> Egress["Egress Proxy 9091"]
    Egress -->|"NodeKey stamped"| Edge
    Supervisor["Supervisor / SDK"] -->|"signals"| Daemon["cloudflare-node"]
    Daemon --> Ingress
    Daemon --> Egress
```

| Concern | Owner | Description |
| :--- | :--- | :--- |
| Public routing | Edge worker | Matches paths, enforces access policy, selects a node, injects origin proof. |
| Admission | Edge worker | Issues grants on operator approval and volatile keys on handshake. |
| Traffic termination | Node ingress | Verifies origin proof and forwards to the application upstream. |
| Outbound identity | Node egress | Stamps platform calls with the volatile node key and restricts destinations. |
| Liveness | Node daemon | Executes the handshake, reports every two seconds, recovers from key eviction. |
| Local state | Node daemon | Persists the grant, the PID, and the informational record. |

The sidecar never decides routing. It advertises a manifest and forwards what the edge sends.

---

## 0.2 Filesystem Contract

| Path | Mode | Purpose |
| :--- | :--- | :--- |
| `/etc/cloudflare-nodes` | `0755` | Configuration root. |
| `/etc/cloudflare-nodes/node_grant` | `0600` | Persistent admission grant. The only credential written to disk. |
| `/run/cloudflare-nodes/node.pid` | `0644` | Live process identifier, removed on clean shutdown. |
| `/run/cloudflare-nodes/node.info` | `0644` | Informational record with node identifier, lifecycle state, and ports. |
| `/run/cloudflare-nodes/drain-waiters` | `0755` | Waiter registry used by drain orchestration. |

Both roots are configurable through `--root` and `--runtime-root`, or through `CLOUDFLARE_NODES_ROOT` and `CLOUDFLARE_NODES_RUNTIME_ROOT`. The grant is written atomically through a temporary file followed by a rename, and its mode is reapplied after the rename.

---

## 0.3 Process Model

| Property | Value | Rationale |
| :--- | :--- | :--- |
| Instances per host | Exactly one | Enforced by the PID file; a second `init` fails with `STATE_CONFLICT`. |
| Runtime | Node.js 20 or later | Required by the fetch client and `AbortSignal.timeout`. |
| Platform | Linux | Physical hosts, virtual machines, and containers. |
| Dependencies | Zero runtime dependencies | The binary ships with the runtime only. |
| Supervisors | External | The CLI never generates or installs `systemd` units. |

---

## 0.4 Shared Identifiers

| Entity | Prefix | Produced By | Stored At |
| :--- | :--- | :--- | :--- |
| **Enrollment** | `enr.` | Edge worker | Not persisted; echoed in events. |
| **Node** | `nod.` | Edge worker | `node.info`. |
| **Grant** | `ngr.` | Edge worker on approval | `node_grant`, mode `0600`. |
| **NodeKey** | `ndk.` | Edge worker on handshake | Memory only; never persisted. |

Header grammar matches the worker contract exactly: `Authorization: NodeGrant <token>` and `Authorization: NodeKey <token>`.

---

## 0.5 Exit Codes

| Code | Name | Condition |
| :--- | :--- | :--- |
| `0` | `SUCCESS` | Command completed. |
| `1` | `VALIDATION_ERROR` | Malformed flags, configuration, or manifest. |
| `2` | `STATE_CONFLICT` | Another instance runs, or no instance exists for a control command. |
| `3` | `CRYPTO_ERROR` | Grant persistence failed. |
| `4` | `NETWORK_ERROR` | The edge was unreachable or answered with an unexpected status. |
| `5` | `ADMISSION_REJECTED` | The operator rejected enrollment, or the handshake was refused. |

Every failure message is lowercase, technical, and free of trailing punctuation. Under `--json` the message is transported inside the error envelope so supervisors never parse prose.
