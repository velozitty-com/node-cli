# 02: CLI Specification

This chapter specifies the eight commands, option precedence, the machine-readable output contract, and the NDJSON event stream consumed by the SDK.

---

## 2.1 Invocation

```bash
cloudflare-node <command> [options]
```

| Rule | Contract |
| :--- | :--- |
| Precedence | Command flags override the JSON file, which overrides environment variables. |
| Output | Human-readable text by default; envelopes and NDJSON under `--json`. |
| Exit code | The canonical table in [Chapter 00](00-organization.md#05-exit-codes). |
| Platform | Linux; `CLOUDFLARE_NODES_ALLOW_NON_LINUX` permits offline development. |

---

## 2.2 Commands

| Command | Purpose | Requires running daemon | Emits |
| :--- | :--- | :--- | :--- |
| `init` | Resolve configuration, enroll when needed, and run the daemon | No | NDJSON events, then a terminal record |
| `drain` | Request graceful draining and wait for `OFFLINE` | Yes | Single envelope |
| `notify` | Signal an immediate liveness report | Yes | Single envelope |
| `stop` | Terminate the daemon, escalating to `SIGKILL` | Yes | Single envelope |
| `status` | Report the recorded process and lifecycle state | No | Single envelope |
| `enroll` | Submit enrollment and persist the approved grant | No | NDJSON events, then a terminal record |
| `benchmark` | Run the deterministic hardware benchmark | No | Single envelope |
| `fingerprint` | Print the deterministic host fingerprint and inventory | No | Single envelope |

### 2.2.1 `init`

| Option | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| `--module` | `String` | Yes | Functional module registered with the edge. |
| `--upstream` | `String` | Yes | Application upstream URL. |
| `--routes` | `String` | Yes | JSON array of route descriptors. |
| `--edge-url` | `String` | Conditional | Cluster base URL; derived from `--domain` when absent. |
| `--domain` | `String` | Conditional | Apex domain producing `https://<domain>`. |
| `--name` | `String` | No | Node moniker; defaults to the sanitized hostname. |
| `--listen-port` | `Integer` | No | Ingress port, default `8080`. |
| `--egress-port` | `Integer` | No | Egress port, default `9091`. |
| `--drain-timeout` | `Integer` | No | Grace period in milliseconds, default `120000`. |
| `--provider` | `String` | No | JSON provider descriptor with `type` and `id`. |
| `--config` | `String` | No | JSON configuration file. |

Under `--json`, `init` emits one line per lifecycle event and keeps running after the terminal record so the stream stays attached to the process.

```json
{"success":true,"data":{"event":"enroll.submitted","name":"checkout-01","module":"checkout"}}
{"success":true,"data":{"event":"node.registered","node_id":"nod.3FCOFEpWeAqPXHyts4KjfXKQidV","status":"starting"}}
{"success":true,"data":{"event":"node.listening","node_id":"nod.3FCOFEpWeAqPXHyts4KjfXKQidV","listen_port":8080,"egress_port":9091}}
{"success":true,"data":{"node_id":"nod.3FCOFEpWeAqPXHyts4KjfXKQidV","status":"ONLINE"}}
```

| Event | Meaning |
| :--- | :--- |
| `enroll.submitted` | Enrollment payload accepted by the edge. |
| `enroll.pending` | Ticket created; polling the operator decision. |
| `enroll.waiting` | Poll iteration without a decision. |
| `enroll.approved` | Grant minted and persisted. |
| `enroll.rejected` | Operator rejected the request. |
| `node.registered` | Handshake accepted; volatile key installed. |
| `node.listening` | Ingress and egress bound. |
| `node.draining` | Drain started. |
| `node.offline` | Listeners closed and PID released. |
| `node.heartbeat_failed` | Transport or protocol failure during liveness. |
| `node.recovering` | Re-handshake scheduled after key eviction. |
| `node.recovered` | Handshake succeeded again. |
| `node.signal` | A supervised signal was received. |

### 2.2.2 `drain`

| Option | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `--timeout` | `Integer` | `drain-timeout` | Maximum wait for `OFFLINE`. |

```json
{"success":true,"data":{"drained":true,"pid":4812,"status":"offline"}}
```

An expired wait returns `{ "drained": false, "status": "draining" }` and exit code `0`, because the request was accepted even though shutdown continues.

### 2.2.3 `notify`

```json
{"success":true,"data":{"notified":true,"pid":4812,"signal":"SIGUSR1"}}
```

### 2.2.4 `stop`

| Option | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `--timeout` | `Integer` | `10000` | Grace period before `SIGKILL`. |

```json
{"success":true,"data":{"running":false,"stopped":true,"pid":4812,"forced":false}}
```

### 2.2.5 `status`

```json
{"success":true,"data":{"running":true,"pid":4812,"node_id":"nod.3FCOFEpWeAqPXHyts4KjfXKQidV","state":"ONLINE","granted":true}}
```

### 2.2.6 `enroll`

Shares the `init` validation set and persists the grant without starting listeners. The terminal record is `{ "node_id": "...", "grant_path": "/etc/cloudflare-nodes/node_grant" }`.

### 2.2.7 `benchmark`

| Option | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `--iterations` | `Integer` | `100000` | SHA-256 iterations for the CPU score. |

```json
{"success":true,"data":{"cpu":{"ops_per_second":182340},"memory":{"bytes_per_second":2147483648},"disk":{"bytes_per_second":734003200},"score":{"composite":12.41},"sampled_at":1758287400000}}
```

### 2.2.8 `fingerprint`

```json
{"success":true,"data":{"fingerprint":"srv_8f1b...","hostname":"node-01","platform":"linux","arch":"x64","release":"6.8.0","hardware":{"cpu":{"cores":8},"ram":{"total":17179869184}}}}
```

---

## 2.3 Output Contract

| Situation | Payload |
| :--- | :--- |
| Success | `{ "success": true, "data": <object> }` |
| Streaming event | `{ "success": true, "data": { "event": "<name>", ...<fields> } }` |
| Failure | `{ "success": false, "error": "<lowercase description>" }` on the error sink |

Collections emitted by future administrative commands follow the paginated envelope of the worker contract. No command currently returns a collection.

---

## 2.4 Error Matrix

| Code | Condition | Example message |
| :--- | :--- | :--- |
| `1` | Unknown command | `unknown command: restart; expected one of init, drain, notify, stop, status, enroll, benchmark, fingerprint` |
| `1` | Missing option | `--module is required and must be a non-empty string` |
| `1` | Invalid manifest | `endpoint at index 0 contains illegal wildcard '*' at /api/*` |
| `1` | Port conflict | `--listen-port and --egress-port must differ` |
| `1` | Configuration file | `configuration file not found at /etc/cloudflare-nodes/node.json` |
| `2` | Second instance | `another node instance is running with pid 4812` |
| `2` | Control without daemon | `node is not running; nothing to drain` |
| `4` | Unreachable edge | `edge request failed: fetch failed` |
| `5` | Rejected admission | `registration rejected: invalid or unknown node grant` |
