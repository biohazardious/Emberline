# Emberline on Kubernetes

A Helm chart for teams that already run Kubernetes. On a single server, the [compose file](../../../README.md#install) is simpler.

**One install is for one person and that person's own accounts**, on Kubernetes too. For a team, install it once per person, each in a namespace of its own.

- [What you need](#what-you-need)
- [Install](#install)
- [Open it from elsewhere](#open-it-from-elsewhere)
- [Docker engine](#docker-engine)
- [Previews in your browser](#previews-in-your-browser)
- [Update](#update)
- [Backups and a forgotten password](#backups-and-a-forgotten-password)
- [Remove](#remove)
- [How it runs](#how-it-runs)

## What you need

- Kubernetes 1.29 or newer with an x86-64 Linux node, and Helm 3 or 4.
- A storage class with block or local storage. NFS does not work: Emberline's parts talk over sockets in these volumes.
- A node with `/dev/net/tun` that lets ordinary users make namespaces, only for the [Docker engine](#docker-engine). Most Linux systems are set up like that.
- One node with room for all of it, by default about 3 GB of memory to start with and 85 GB of volumes. Builds need more memory.
- The agents are kept inside their own project only when the node's kernel has Landlock (Linux 6.2 or newer); see [SECURITY.md](../../../SECURITY.md#kept-inside-the-project).

## Install

```bash
helm install emberline oci://ghcr.io/biohazardious/charts/emberline \
  --namespace emberline --create-namespace \
  --set timeZone=Europe/Berlin
kubectl -n emberline rollout status deploy/emberline-core --timeout=15m
kubectl -n emberline port-forward svc/core 7420:7420
```

Then open <http://127.0.0.1:7420> **right away and choose the admin password**: whoever opens a new install first from a private network chooses it, within an hour of the start. Do this before you add an Ingress. To have it set from the beginning, put `EMBERLINE_INITIAL_PASSWORD` into the Secret that `existingSecret` names; you change it in Emberline later.

`helm test emberline -n emberline` checks that every part answers. All settings are in [values.yaml](values.yaml), with what they do. Put yours in a file of your own and pass it with `-f`.

Every release of Emberline has a chart of the same version, which installs that release. Without `--version` you get the newest. From a checkout of the repository, use `deploy/helm/emberline` in place of the `oci://` address. To check that a chart comes from this repository, use the `cosign verify` command in [SECURITY.md](../../../SECURITY.md#verifying-an-image) with `IMAGE=ghcr.io/biohazardious/charts/emberline:<version>`.

## Open it from elsewhere

Protect Emberline like SSH access, and use HTTPS. With an Ingress:

```yaml
ingress:
  enabled: true
  className: traefik
  host: emberline.example.com
  tlsSecret: emberline-tls
```

With the Gateway API, set `httpRoute.enabled`, `httpRoute.parentRefs` and `httpRoute.hostnames` instead.

- Host names set here are allowed by themselves. Add others to `allowedHosts`.
- With either one, Emberline believes the `X-Forwarded-*` headers of whoever connects from a private address. The proxy must overwrite `X-Forwarded-For` and `X-Forwarded-Host`, not add to what a visitor sent. Set `trustProxy: false` if yours does not. Better is to name your proxies: their addresses or your cluster's pod range in `trustProxy`, and their namespace in `networkPolicy.webFrom`, so that nothing else in the cluster reaches the web port.
- The proxy must pass WebSockets and uploads of 45 MB.
- If you are signed out again and again, your cluster shows Emberline a changing address. Set `sessionBindIp: false`.

## Docker engine

Off by default here, unlike in the compose file. Agents need it only to build and run containers, and for previews from a project's compose file. It runs without root, but in a **privileged** pod, which could reach the node; read [SECURITY.md](../../../SECURITY.md#the-docker-engine) first, and prefer a node of its own.

```bash
kubectl label namespace emberline pod-security.kubernetes.io/enforce=privileged   # only if your cluster restricts pods
helm upgrade emberline oci://ghcr.io/biohazardious/charts/emberline --version <installed version> \
  -n emberline --reuse-values --set docker.enabled=true
```

`helm list -n emberline` shows the installed version. Turning the engine on or off restarts the runner, which stops running agents. Without the engine, everything meets the `baseline` Pod Security Standard.

## Previews in your browser

Emberline's live browser shows your apps without any setup. To open them in your own browser too, their ports must be reachable, without a password:

```yaml
previews:
  type: NodePort
  host: http://node1.lan # a name or address of a node
```

They then use the ports 30300 to 30349 of your nodes. Several installs in one cluster need ranges of their own (`previews.runnerPorts`, `previews.dockerPorts`). With `type: LoadBalancer`, the ports are 4300 to 4349. With the Docker engine on, the runner and the engine get a service each, so both must share one address (MetalLB and Cilium have an annotation for that, set in `previews.annotations`).

## Update

An update stops running agents, so do it when none is working, and read the [changelog](../../../CHANGELOG.md) first.

```bash
helm upgrade emberline oci://ghcr.io/biohazardious/charts/emberline -n emberline --reset-then-reuse-values
```

Core copies the database before it changes it. Core and the runner must always be the same version, so if you set image tags yourself, change both.

## Backups and a forgotten password

**Settings → Backups** works as everywhere. On the command line, and to copy a backup out:

```bash
kubectl -n emberline exec deploy/emberline-core -c core -- node dist/backup.js
kubectl -n emberline exec deploy/emberline-core -c core -- cat /data/backups/<file> > <file>
```

A backup holds the database, not the projects, and its secrets need the key in `/data/secrets.key`. Anyone with a copy of the whole volume has both. Keep a copy of that key somewhere else, or better give Emberline your own in a Secret (`existingSecret`, entry `EMBERLINE_SECRETS_KEY`).

A forgotten password: run this, then choose a new one at once. The sign-in page asks for it by itself.

```bash
kubectl -n emberline exec deploy/emberline-core -c core -- reset-password
```

## Remove

```bash
helm uninstall emberline -n emberline
```

The volumes stay, and an install with the same name in the same namespace takes them up again. Deleting them deletes your projects, sign-ins and settings: `kubectl -n emberline delete pvc -l app.kubernetes.io/instance=emberline`.

## How it runs

Core, the runner, ops and the Docker engine are the same four parts as in the compose file, each in a pod of its own. They are not one pod on purpose: containers in a pod share one address, and Emberline tells agents from its own commands by theirs. They always run on the same node, because they share volumes. There is one of each; more replicas are not possible.

- **Agents cannot reach the cluster's API with an account of yours:** no pod gets a service account token. They can reach whatever the network lets them, such as other services in the cluster. To limit that, add a NetworkPolicy with `egress` rules for the pods labelled `app.kubernetes.io/component: runner` (and `docker`); they need DNS and port 7420 of `core`.
- **Connections to the runner, ops and the engine** are limited to Emberline's own pods by a NetworkPolicy, if your network enforces those.
- **When a node is drained**, all parts move together once none is left on it. A volume that exists only on that node, as with local storage, cannot move.
