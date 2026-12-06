# Compute Node Sidecar & CLI

This documentation suite specifies the sidecar daemon shipped as `@cloudflare-nodes/node-cli`. The package registers a host with a cluster, runs the ingress reverse proxy and the egress forward proxy, reports liveness, and profiles the hardware.

---

## 1. Documentation Suite

| Chapter | Title | Scope |
| :--- | :--- | :--- |
| **[00](00-organization.md)** | **Organization & Contracts** | Responsibilities, sidecar topology, filesystem layout, exit codes, and shared protocols. |
| **[01](01-architecture-and-lifecycle.md)** | **Architecture & Lifecycle** | Seven-state machine, daemon orchestration, signals, heartbeat, reconnection, and draining. |
| **[02](02-cli-specification.md)** | **CLI Specification** | Eight commands, option precedence, envelope contract, and the NDJSON event stream. |
| **[03](03-configuration-and-ingress-egress.md)** | **Configuration, Ingress & Egress** | Configuration resolution, origin proof verification, upstream forwarding, and the egress allowlist. |

---

## 2. Canonical Cross-References


Worker contract: [Worker Documentation](../../../worker/docs/README.md).

Control surface: [SDK Documentation](../../sdk-javascript/docs/README.md).

---

## 3. Schema Contracts

| Schema | File |
| :--- | :--- |
| **RouteEndpoint** | [route_endpoint.schema.json](../schema/route_endpoint.schema.json) |
| **ClusterNode** | [node.schema.json](../schema/node.schema.json) |
| **NodeGrant** | [node_grant.schema.json](../schema/node_grant.schema.json) |
| **SessionTokenRecord** | [session_token.schema.json](../schema/session_token.schema.json) |
| **AuditEvent** | [audit_event.schema.json](../schema/audit_event.schema.json) |

The local copies are vendored from `cloudflare-worker/schema` and verified by a contract test. The canonical source is the worker repository.

---

## 4. Operations

Host preparation, grant provisioning, service supervision, and the verification suite are specified in [DEPLOYMENT.md](../DEPLOYMENT.md).
