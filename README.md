# Compute Node Sidecar & CLI (`@cloudflare-nodes/node-cli`)

Sidecar daemon and command line interface for compute nodes: enrollment, registration handshake, periodic liveness, ingress reverse proxy with origin proof verification, egress forward proxy, hardware profiling, and graceful draining.

---

## 1. Documentation

* [**Documentation Suite**](docs/README.md)
* [00 — Organization & Contracts](docs/00-organization.md)
* [01 — Architecture & Lifecycle](docs/01-architecture-and-lifecycle.md)
* [02 — CLI Specification](docs/02-cli-specification.md)
* [03 — Configuration, Ingress & Egress](docs/03-configuration-and-ingress-egress.md)

---

## 2. Modules

### `src/cli.js`
Command dispatcher for `init`, `drain`, `notify`, `stop`, `status`, `enroll`, `benchmark`, and `fingerprint`. Emits canonical envelopes and the NDJSON event stream.

### `src/config.js`
Flag parsing and configuration resolution with strict precedence: flags, then the JSON file, then environment variables. Validation fails before any listener binds.

### `src/daemon.js`
Lifecycle orchestration: grant acquisition, handshake, listener startup, heartbeat loop, key eviction recovery, draining, and signal handling.

### `src/state/machine.js`
Seven-state transition guard covering `ENROLL`, `BOOT`, `HELLO`, `STARTING`, `ONLINE`, `DRAINING`, and `OFFLINE`.

### `src/state/pid.js`
Single-instance guarantees, informational records, and drain waiter coordination.

### `src/proxy/ingress.js`
Reverse proxy that verifies the dynamic origin proof in constant time, exposes `/drain`, serves only while routable, and strips cluster credentials before forwarding to the upstream.

### `src/proxy/egress.js`
Forward proxy that stamps outbound platform calls with the volatile node key and refuses destinations outside the declared platform.

### `src/cluster/client.js`
Protocol client with bounded timeouts and status classification for enrollment, handshake, heartbeat, drain, and audit.

### `src/cluster/enroll.js`
Enrollment workflow with operator polling and atomic grant persistence.

### `src/cluster/crypto.js`
Grant persistence at mode `0600`, constant-time comparison, and the perimeter digest.

### `src/hardware/sysinfo.js`
Hardware inventory, deterministic host fingerprint, and the deterministic benchmark.

---

## 3. Usage

```bash
cloudflare-node init \
  --domain example.com \
  --module checkout \
  --upstream http://127.0.0.1:3000 \
  --routes '[{"path":"/api/ping","methods":["GET"],"type":"api","access":{"public":true}}]'
```

```bash
cloudflare-node status --json
cloudflare-node benchmark --json
```

Installation, grant provisioning, and supervision are documented in [DEPLOYMENT.md](DEPLOYMENT.md).
