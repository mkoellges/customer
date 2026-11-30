#!/usr/bin/env bash
# Builds the image for amd64 and arm64 and pushes it.
#
# Two things about multi-arch that bite if you write the command by hand:
#
#   1. A multi-platform build cannot be loaded into the local docker image
#      store. --load handles one platform only. So the result has to go
#      straight to a registry with --push, and there is no "build now, push
#      later" for both architectures in one go.
#   2. It needs a builder with the docker-container driver. The default
#      "docker" builder cannot produce a manifest list.
#
# The image itself carries nothing environment specific. The same tag runs in
# staging and in production; they differ only in which tag their overlay pins.
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$APP_DIR"

PLATFORMS="linux/amd64,linux/arm64"

if [ $# -ne 1 ]; then
  cat >&2 <<USAGE
usage: $0 <name>/<image>:<tag>

  example: $0 mkoellges/example-app:2.0.0

  Builds for $PLATFORMS and pushes. You have to be logged in
  (docker login) first, because a multi-arch build cannot stay local.

  To check the build without pushing:
    docker buildx build --platform $PLATFORMS .
USAGE
  exit 2
fi

TAG="$1"
BUILDER_FALLBACK="multiarch"

# Can this builder do both architectures? A broken builder (a podman endpoint
# with no socket, say) makes inspect fail, and that has to count as "no", not as
# a crash.
builder_ok() {
  local out
  out=$(docker buildx inspect --bootstrap ${1:+--builder "$1"} 2>/dev/null) || return 1
  grep -q 'linux/arm64' <<<"$out" && grep -q 'linux/amd64' <<<"$out"
}

# Pick a builder without touching the user's default. An earlier version of this
# script gated on the active builder and told you to create one; when the active
# builder happened to be a broken one it refused to build although several
# working builders were sitting right there, and its advice then failed because
# the builder it suggested already existed.
BUILDER=""
if builder_ok ""; then
  BUILDER=$(docker buildx inspect 2>/dev/null | awk '/^Name:/ {print $2; exit}')
  echo "using the active builder: $BUILDER"
else
  for cand in $(docker buildx ls --format '{{.Name}}' 2>/dev/null | sort -u); do
    if builder_ok "$cand"; then BUILDER="$cand"; break; fi
  done
  if [ -n "$BUILDER" ]; then
    echo "the active builder cannot build both architectures, using: $BUILDER"
  else
    echo "no builder can build both architectures, creating '$BUILDER_FALLBACK'"
    # create fails when the name is taken, which is fine: it then already exists.
    docker buildx create --name "$BUILDER_FALLBACK" >/dev/null 2>&1 || true
    builder_ok "$BUILDER_FALLBACK" \
      || { echo "could not get a builder for $PLATFORMS" >&2; exit 1; }
    BUILDER="$BUILDER_FALLBACK"
  fi
fi

echo "building $TAG for $PLATFORMS"
# Recorded in the image so the About window can name the exact build. The commit
# gains a -dirty suffix when the tree has uncommitted changes, because an image
# built from a dirty tree does not correspond to any commit.
COMMIT=$(git rev-parse --short HEAD 2>/dev/null || echo unbekannt)
git diff --quiet 2>/dev/null || COMMIT="$COMMIT-dirty"
BUILT=$(date -u +'%Y-%m-%d %H:%M UTC')
echo "commit $COMMIT, gebaut $BUILT"

docker buildx build --builder "$BUILDER" --platform "$PLATFORMS" \
  --build-arg GIT_COMMIT="$COMMIT" --build-arg BUILD_DATE="$BUILT" \
  -t "$TAG" --push .

echo
echo "pushed. architectures in the manifest:"
docker manifest inspect "$TAG" \
  | grep -E '"architecture"|"os"' \
  | paste - - \
  | sed 's/^/  /'
