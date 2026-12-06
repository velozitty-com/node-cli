# 01: Architecture & Lifecycle

This chapter specifies the seven-state machine, the daemon orchestration sequence, the signal contract, heartbeat recovery, and graceful draining.

---

## 1.1 State Machine

```mermaid
stateDiagram-v2
    [*] --> ENROLL: no persisted grant
    ENROLL --> BOOT: operator approved
    [*] --> BOOT: grant present
    BOOT --> HELLO: configuration valid
    HELLO --> STARTING: 200 from POST /cluster/hello
    HELLO --> OFFLINE: 401 or 403
    STARTING --> ONLINE: first accepted heartbeat
    STARTING --> DRAINING: drain requested during startup
    ONLINE --> DRAINING: SIGUSR2, invite drain, or edge drain
    ONLINE --> HELLO: 401 on heartbeat
    DRAINING --> OFFLINE: listeners closed or timeout
    OFFLINE --> [*]
```

| State | Routable | Ingress behaviour | Heartbeat |
| :--- | :--- | :--- | :--- |
| `ENROLL` | No | Not listening | None |
| `BOOT` | No | Not listening | None |
| `HELLO` | No | Not listening | None |
| `STARTING` | Yes | Serves, rejects when proof is absent | Every 2000 ms |
| `ONLINE` | Yes | Serves | Every 2000 ms |
| `DRAINING` | No | Answers `503 service unavailable` | Reports `draining` |
| `OFFLINE` | No | Listeners closed | None |

Illegal transitions return `false` and leave the state untouched. The machine is the single authority: no module mutates `state` directly.

---

## 1.2 Startup Sequence

1. `init` resolves the configuration and validates the route manifest.
2. The daemon acquires the PID file; a live foreign identifier aborts with `STATE_CONFLICT`.
3. The grant is read from disk. When absent, the `ENROLL` state submits the host profile and polls until the operator decides.
4. `BOOT` transitions to `HELLO` and the handshake advertises hardware, fingerprint, and the route manifest with the mandatory `/drain` route appended.
5. The response supplies the node identifier and the volatile key, and the machine enters `STARTING`.
6. Ingress and egress bind their ports, and the origin proof key is installed.
7. The first heartbeat is sent; acceptance transitions to `ONLINE`.
8. The informational record is persisted and the heartbeat interval is scheduled.

Failure at the handshake transitions to `OFFLINE` and exits with `ADMISSION_REJECTED` or `NETWORK_ERROR` depending on the status.

---

## 1.3 Heartbeat and Recovery

| Constant | Value | Behaviour |
| :--- | :--- | :--- |
| `HEARTBEAT_INTERVAL` | `2000` ms | Nominal cadence; the edge declares a node offline after ten seconds of silence. |
| `MIN_HEARTBEAT_INTERVAL` | `500` ms | Edge-side flood floor. |
| `MAX_RECONNECT_ATTEMPTS` | `10` | Recovery budget before the daemon reports exhaustion. |
| `MAX_RECONNECT_DELAY` | `30000` ms | Exponential ceiling for recovery backoff. |

A heartbeat carrying `status: draining` is sent while the node drains. A `401` response means the volatile key was evicted, either by a coordinator restart or by a grant revocation; the daemon re-executes the handshake with the persisted grant and resumes without restarting the listeners. A `429` response is not a failure: the node keeps its key and reports on the next tick.

---

## 1.4 Signal Contract

| Signal | Handler | Effect |
| :--- | :--- | :--- |
| `SIGTERM` | Clean shutdown | Drain, close listeners, remove the PID, exit `0`. |
| `SIGINT` | Clean shutdown | Identical to `SIGTERM`. |
| `SIGUSR1` | Immediate report | Sends one heartbeat outside the cadence. Used by `notify`. |
| `SIGUSR2` | Drain only | Drains and exits `0`. Used by `drain`. |

Signals are installed before the handshake so a supervisor can stop a daemon that is still enrolling.

---

## 1.5 Draining

```mermaid
sequenceDiagram
    autonumber
    participant Supervisor
    participant Daemon
    participant Edge
    participant Ingress

    Supervisor->>Daemon: SIGUSR2
    Daemon->>Daemon: transition DRAINING
    Daemon->>Edge: POST /drain with NodeKey
    Edge-->>Daemon: 200 draining
    Daemon->>Ingress: stop accepting, close connections
    Daemon->>Daemon: wait for drain timeout
    Daemon->>Edge: final heartbeat with status draining
    Daemon->>Daemon: transition OFFLINE
    Daemon->>Supervisor: node.offline event
```

| Constant | Value | Meaning |
| :--- | :--- | :--- |
| `DEFAULT_DRAIN_TIMEOUT` | `120000` ms | Grace period before listeners are forcibly closed. |
| `DEFAULT_STOP_TIMEOUT` | `10000` ms | Window used by `stop` before escalating to `SIGKILL`. |

Draining is idempotent: a second request while `DRAINING` returns the current state without re-running the sequence.

---

## 1.6 Informational Record

`node.info` carries the machine record so operators and the SDK observe the daemon without a control socket.

```json
{
  "running": true,
  "pid": 4812,
  "node_id": "nod.3FCOFEpWeAqPXHyts4KjfXKQidV",
  "state": "ONLINE",
  "started_at": 1758287400000,
  "listen_port": 8080,
  "egress_port": 9091,
  "granted": true
}
```

The record is rewritten when the daemon starts, when it drains, and when it goes offline. `status` merges the live PID with this record and falls back to `{ running: false, pid: null }` when the process is gone.
