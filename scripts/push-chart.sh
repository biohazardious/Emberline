#!/bin/sh
#
# Packages the Helm chart and pushes it to an OCI registry (CI, on a version tag). Uses Docker's
# saved sign-in to that registry. Refuses a chart of another version than the one asked for.
# The last line it prints is the pushed chart's digest: `digest=sha256:…`.
#
#   scripts/push-chart.sh ghcr.io/<owner>/charts <version> [helm push flags]
set -eu
repository="$1"
version="$2"
shift 2
root="$(cd "$(dirname "$0")/.." && pwd)"
config="${DOCKER_CONFIG:-$HOME/.docker}/config.json"

# shellcheck disable=SC2016 # expanded in the container
docker run --rm --network host -v "$root/deploy/helm/emberline:/chart:ro" -v "$config:/config.json:ro" \
  --entrypoint /bin/sh alpine/helm:4.3.3 -ec '
    repository="$1"; version="$2"; shift 2
    helm package /chart --destination /tmp
    test -f "/tmp/emberline-$version.tgz" || { echo "the chart is not version $version" >&2; exit 1; }
    helm push "/tmp/emberline-$version.tgz" "oci://$repository" --registry-config /config.json "$@" >/tmp/push 2>&1 ||
      { cat /tmp/push >&2; exit 1; }
    cat /tmp/push
    sed -n "s/^Digest: */digest=/p" /tmp/push
  ' sh "$repository" "$version" "$@"
