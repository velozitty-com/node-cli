# 03: Configuration, Ingress & Egress

This chapter specifies configuration resolution, the route manifest, origin proof verification, upstream forwarding, and the outbound allowlist.

---

## 3.1 Configuration Resolution

```mermaid
flowchart LR
    Flags["Command flags"] --> Merge["Resolution"]
    File["JSON configuration file"] --> Merge
    Env["Environment variables"] --> Merge
    Merge --> Validate["Fail-fast validation"]
    Validate --> Client["Edge client and proxies"]
```

Precedence is strict: a flag wins over the file, and the file wins over the environment. Empty strings are treated as absent, so a shell expansion that produces nothing never shadows a lower-precedence value.

### 3.1.1 Configuration File

```json
{
  "domain": "example.com",
  "name": "checkout-01",
  "module": "checkout",
  "upstream": "http://127.0.0.1:3000",
  "listen_port": 8080,
  "egress_port": 9091,
  "drain_timeout": 120000,
  "aliases": ["www.example.com"],
  "addresses": ["198.51.100.25"],
  "provider": { "type": "hetzner", "id": "server-12345" },
  "routes": [
    { "path": "/api/checkout/pay", "methods": ["POST"], "type": "api", "access": { "public": true, "auth": { "required": true, "scopes": ["checkout.pay"], "every": false } } },
    { "path": "/checkout", "methods": ["GET"], "type": "ui", "access": { "public": true } }
  ]
}
```

| Field | Type | Constraint / Enum | Description |
| :--- | :--- | :--- | :--- |
| `domain` | `String` | Lowercase apex | Derives `https://<domain>` when `edge_url` is absent. |
| `edge_url` | `String` | `http` or `https` | Explicit cluster base URL. |
| `name` | `String` | 1 to 64 characters | Node moniker. |
| `module` | `String` | Non-empty | Functional module. |
| `upstream` | `String` | `http` URL | Application upstream. |
| `listen_port` | `Integer` | `1` to `65535` | Ingress port. |
| `listen_host` | `String` | IPv4 or IPv6 literal | Ingress bind address, default `127.0.0.1`. |
| `egress_port` | `Integer` | `1` to `65535` | Egress port; distinct from `listen_port`. |
| `egress_bind_host` | `String` | IPv4 or IPv6 literal | Egress bind address, default `127.0.0.1`. |
| `drain_timeout` | `Integer` | Milliseconds | Drain grace period. |
| `aliases` | `Array<String>` | Fully qualified domains | Additional hostnames admitted by egress. |
| `addresses` | `Array<String>` | 1 to 16 IP strings | Addresses declared at enrollment. |
| `allowed_hosts` | `Array<String>` | Hostnames | Additional egress destinations. |
| `provider` | `Object` | `{ type, id }` | Infrastructure descriptor. |
| `routes` | `Array` | Non-empty | Advertised manifest. |
| `grant` | `String` | Absolute path | Grant file override. |
| `root` | `String` | Absolute path | Configuration root, default `/etc/cloudflare-nodes`. |
| `runtime_root` | `String` | Absolute path | Runtime root, default `/run/cloudflare-nodes`. |

Environment variables mirror every scalar: `EDGE_URL`, `DOMAIN`, `NODE_NAME`, `MODULE`, `UPSTREAM_URL`, `LISTEN_PORT`, `LISTEN_HOST`, `EGRESS_PORT`, `EGRESS_BIND_HOST`, `DRAIN_TIMEOUT`, `GRANT_PATH`, `ALIASES`, `NODE_ADDRESSES`, `ALLOWED_HOSTS`.

---

## 3.2 Route Manifest

The node advertises routes and the edge matches them. Patterns use braces exclusively: `{id}` captures one segment and `{+path}` captures the remainder.

| Pattern | Specificity | Matches | Rejected |
| :--- | :--- | :--- | :--- |
| `/api/order` | `4` | `/api/order`, `/api/order/` | `/api/order/1` |
| `/api/order/{id}` | `3` | `/api/order/9` | `/api/order/9/items` |
| `/api/{+rest}` | `2` | `/api/anything/deep` | — |
| `/api/*` | — | — | `illegal wildcard` |
| `/api/:id` | — | — | `legacy ':param' syntax` |

Validation runs before the daemon binds a port and before any manifest is advertised. An invalid manifest never reaches the cluster.

The mandatory `/drain` route is appended by the daemon with `access.modules: []`, which restricts it to the edge worker.

---

## 3.3 Ingress Behaviour

```mermaid
sequenceDiagram
    autonumber
    participant Edge
    participant Ingress
    participant Upstream

    Edge->>Ingress: POST /drain with NodeKey
    Ingress->>Ingress: drain callback, respond 200 draining
    Edge->>Ingress: GET /api/ping with origin proof
    Ingress->>Ingress: constant-time proof comparison
    Ingress->>Ingress: strip proof and node headers
    Ingress->>Upstream: GET /api/ping with forwarding headers
    Upstream-->>Edge: response through the same path
```

| Condition | Response |
| :--- | :--- |
| Missing or mismatched origin proof | `403 forbidden: missing or invalid origin proof` |
| Proof valid, state `STARTING` | Served |
| Proof valid, state `DRAINING` or `OFFLINE` | `503 service unavailable: node is <state>` |
| Upstream refused or unreachable | `502 bad gateway: upstream unreachable` |
| Upstream exceeded ten seconds | `502 bad gateway: upstream unreachable` |
| `Upgrade: websocket` with valid proof | Bidirectional tunnel with the handshake replayed |

Forwarding headers added by the ingress are `x-forwarded-for` and `x-forwarded-proto`. The proof header `x-worker-authorization` and the identity headers `x-node-id` and `x-node-module` are removed before the upstream request, so the application never observes cluster credentials.

---

## 3.4 Egress Behaviour

The egress proxy accepts absolute-URI requests and `CONNECT` tunnels, and refuses any destination outside `edge_url`, `domain`, `aliases`, and `allowed_hosts`.

| Method | Handling |
| :--- | :--- |
| `GET`, `POST`, `PUT`, `PATCH`, `DELETE` | Forwarded with `x-worker-authorization: NodeKey <ndk>` and `x-node-id`. |
| `CONNECT` | TCP tunnel established after the allowlist check. |
| Disallowed host | `403 forbidden: host is not part of the declared platform`. |
| Unreachable destination | `502 bad gateway: upstream unreachable`. |

The egress proxy removes `proxy-authorization` and `proxy-connection` before forwarding and never accepts a caller-supplied proof header in its place.

---

## 3.5 Timing Constants

| Constant | Value | Unit | Scope |
| :--- | :--- | :--- | :--- |
| `DEFAULT_REQUEST_TIMEOUT` | `10000` | ms | Edge client and upstream forwarding. |
| `HEARTBEAT_INTERVAL` | `2000` | ms | Liveness cadence. |
| `MIN_HEARTBEAT_INTERVAL` | `500` | ms | Edge flood floor. |
| `ENROLL_POLL_INTERVAL` | `3000` | ms | Enrollment polling. |
| `ENROLL_TIMEOUT` | `28800000` | ms | Enrollment deadline, eight hours. |
| `DEFAULT_DRAIN_TIMEOUT` | `120000` | ms | Drain grace period. |
| `DEFAULT_STOP_TIMEOUT` | `10000` | ms | Stop escalation window. |
| `MAX_RECONNECT_ATTEMPTS` | `10` | attempts | Recovery budget. |
| `MAX_RECONNECT_DELAY` | `30000` | ms | Recovery backoff ceiling. |
