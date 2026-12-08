# Deployment: `@velozitty/node-cli`

Operational procedure for installing, provisioning, supervising, and verifying a compute node.

---

## 1. Prerequisites

| Requirement | Detail |
| :--- | :--- |
| **Runtime** | Node.js 20 or later |
| **Platform** | Linux with a writable `/etc/node-cli` and `/run/node-cli` |
| **Network** | Outbound HTTPS to the cluster URL |
| **Application** | A live upstream reachable from the host, for example `http://127.0.0.1:3000` |
| **Cluster access** | An open enrollment window, or an operator-issued grant |

The package has no runtime dependencies.

---

## 2. Installation

```bash
npm install -g @velozitty/node-cli
node-cli --help
```

For a project-local installation:

```bash
npm install --save @velozitty/node-cli
npx node-cli status
```

---

## 3. Directory Preparation

```bash
install -d -m 0755 /etc/node-cli
install -d -m 0755 /run/node-cli
```

| Path | Mode | Owner |
| :--- | :--- | :--- |
| `/etc/node-cli` | `0755` | `root` |
| `/etc/node-cli/node_grant` | `0600` | The account running the daemon |
| `/run/node-cli` | `0755` | The account running the daemon |

The grant is the only credential on disk. It is created by `enroll` or by the first `init` after operator approval, and it is always written atomically.

---

## 4. Enrollment

```bash
node-cli enroll \
  --domain example.com \
  --module checkout \
  --upstream http://127.0.0.1:3000 \
  --routes '[{"path":"/api/ping","methods":["GET"],"type":"api","access":{"public":true}}]' \
  --json
```

1. The command submits the host profile and prints `enroll.submitted`.
2. The operator approves the ticket on the edge with `POST /cluster/authorizations/approve`.
3. The command prints `enroll.approved` and writes the grant.

Polling continues for up to eight hours; a rejection terminates with exit code `5`.

---

## 5. Starting the Daemon

```bash
node-cli init \
  --domain example.com \
  --module checkout \
  --upstream http://127.0.0.1:3000 \
  --routes '[{"path":"/api/ping","methods":["GET"],"type":"api","access":{"public":true}}]' \
  --json
```

| Event | Expected sequence |
| :--- | :--- |
| `node.registered` | Handshake accepted; volatile key installed. |
| `node.listening` | Ingress and egress bound. |
| Terminal record | `{ "node_id": "...", "status": "ONLINE" }`. |

The CLI does not install or generate `systemd` units. Supervisors such as `systemd`, `runit`, or a container entry point start the binary directly and forward `SIGTERM` for graceful shutdown.

```ini
[Service]
ExecStart=/usr/bin/node-cli init --config /etc/node-cli/node.json
ExecReload=/bin/kill -USR1 $MAINPID
TimeoutStopSec=150
Restart=always
```

The unit above is illustrative; it is not shipped by the package.

---

## 6. Operating the Node

| Task | Command | Effect |
| :--- | :--- | :--- |
| Inspect state | `node-cli status --json` | Reads the PID and the informational record. |
| Force a report | `node-cli notify` | Sends `SIGUSR1` for an immediate heartbeat. |
| Drain | `node-cli drain --timeout 60000` | Sends `SIGUSR2` and waits for `OFFLINE`. |
| Stop | `node-cli stop` | Sends `SIGTERM`, escalating to `SIGKILL`. |
| Benchmark | `node-cli benchmark --json` | Deterministic CPU, memory, and disk scores. |
| Fingerprint | `node-cli fingerprint --json` | Stable host digest and inventory. |

### 6.1 Rotating a Grant

1. Revoke the grant on the edge with `DELETE /cluster/grant/{id}`.
2. Remove `/etc/node-cli/node_grant`.
3. Run `node-cli enroll` again and approve the new ticket.
4. Restart the daemon.

A revoked grant causes the next handshake to fail with `401`, so the daemon cannot silently continue with stale authority.

---

## 7. Local Development

```bash
NODE_CLI_ALLOW_NON_LINUX=1 \
NODE_CLI_ROOT=/tmp/node-cli/etc \
NODE_CLI_RUNTIME_ROOT=/tmp/node-cli/run \
node-cli init --edge-url http://127.0.0.1:8787 --module checkout --upstream http://127.0.0.1:3000 --routes '[{"path":"/api/ping","methods":["GET"],"access":{"public":true}}]'
```

Local mode requires `LOCAL=true` on the worker, which accepts synthetic grants and the `local-debug-secret` credential.

---

## 8. Verification

```bash
npm test
```

| Suite | Coverage |
| :--- | :--- |
| `route.test.js` | Manifest validation, specificity ordering, method constraints, parameter decoding |
| `machine.test.js` | Legal and illegal transitions, routing eligibility |
| `config.test.js` | Precedence, alias parsing, missing file, init validation |
| `client.test.js` | Grant headers, status classification, malformed responses, digest helpers, reporter envelopes |

The schema copy in `schema/` is compared against `cloudflare-worker/schema` by the contract test; a divergence fails the suite.

---

## 9. Compatibility Matrix

| CLI | Worker | SDK | Notes |
| :--- | :--- | :--- | :--- |
| `1.0.x` | `1.0.x` | `1.0.x` | Flat lifecycle envelopes; unversioned endpoints; NDJSON events stable. |
