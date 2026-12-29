# The app for TrueNAS's catalog

[`emberline/`](emberline) is Emberline as an app of [truenas/apps](https://github.com/truenas/apps), in the layout of its `ix-dev/community/` folder. Once it is accepted there, TrueNAS users install Emberline by filling in a form. To install it on TrueNAS today, see [docs/TRUENAS.md](../../docs/TRUENAS.md).

TrueNAS reads apps only from that repository, so this folder does nothing on its own. After the app is accepted, the copy there is the one that counts, and their bot follows new image versions.

| File                            | What it is                                                           |
| ------------------------------- | -------------------------------------------------------------------- |
| `questions.yaml`                | The form                                                             |
| `templates/docker-compose.yaml` | Turns the answers into a compose file, with the catalog's library    |
| `ix_values.yaml`                | The images, pinned by digest, and fixed values                       |
| `app.yaml`                      | Name, version, capabilities, users. Their script writes a part of it |
| `templates/test_values/`        | Two sets of answers their CI installs: everything on, and no Docker  |

## Differences from `deploy/compose.yaml`

- Data, projects, the agents' home, their tools and the Docker engine's images are datasets (or folders of the user's), not Docker volumes. A short-lived `permissions` container gives them to uid 1000.
- Every container drops all capabilities. The runner gets back the eight its entrypoint and ptyd need.
- Each container has a CPU and memory limit, from the form.
- With the Docker engine off there is no privileged container at all.
- The Docker image has a fixed version instead of a moving tag, as the catalog asks.

A change to the services, volumes or variables in `deploy/compose.yaml` belongs here too.

## Try a change

```bash
git clone https://github.com/truenas/apps && cd apps
cp -r <emberline>/deploy/truenas/emberline ix-dev/community/
./.github/scripts/ci.py --app emberline --train community --test-file basic-values.yaml --wait=true
./.github/scripts/ci.py --app emberline --train community --test-file no-docker-values.yaml
./.github/scripts/port_validation.py
```

`ci.py` needs Docker and PyYAML, installs the app and waits until every container is healthy. It keeps its data in `/opt/tests/mnt`. Copy the `app.yaml` it writes back, without its new `version`.

Tried on 2026-12-29 at 0.21.0 on a plain Linux Docker, with images built from the sources because the published ones could not be downloaded there: both sets of answers start, the end-to-end smoke test passes, data survives a removed and reinstalled app, and previews answer from the runner and from the Docker engine. Not tried: a real TrueNAS (ZFS, the form itself) and the live browser.

## Propose it

1. Set the newest release: the two Emberline tags with their digests in `ix_values.yaml`, and `app_version` in `app.yaml`.
2. Open an app request in [truenas/apps](https://github.com/truenas/apps/issues) and wait for an answer. Say that the `docker` container is privileged and can be turned off in the form. Apps with such a container are in the catalog (Concourse, Kasm Workspaces), but the TrueNAS team decides on each one.
3. Open a pull request with `ix-dev/community/emberline`. Attach the icon (`apps/web/public`) and the screenshots (`docs/images`): the reviewer uploads them, and the address of the icon in `app.yaml` works only after that. Their template asks whether a language model wrote part of it: say yes.
