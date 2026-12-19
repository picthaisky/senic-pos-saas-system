#!/bin/sh
# Runs one command in a container that has this checkout at the same path and as the same user.
# Jenkins then needs no tool of its own but git and the docker CLI: Node, .NET and Python each come
# from their image (deploy/README.md, "Release ด้วย Jenkins").
#
#   sh deploy/jenkins/in-container.sh [--docker] [--network <name>] [--env <NAME>]... <image> <command> [argument]...
#
#   --docker    The command may use Docker: the host's, through its socket.
#   --network   Join this Docker network, to reach a container on it by name.
#   --env       Hand this variable on, by name. Its value is never part of a command line.
#   <image>     "tools" (Node, git, the docker CLI) and "dotnet" (the .NET SDK and Node) are the
#               stages of deploy/jenkins/Dockerfile, built when this host does not have them.
#
# Jenkins usually runs in a container itself and starts the others beside it, on the same Docker.
# A path Jenkins sees is then not a path of the host. So this asks Docker which volume of Jenkins'
# own container holds the checkout, and mounts that part of it and nothing more: the checkout, the
# run's temporary folder beside it, and the packages npm and NuGet downloaded (kept for the next
# run). The rest of Jenkins' home, where its secrets are, is not in the new container, and neither
# is Docker's socket without --docker.
#
#   CI_CONTAINER   Jenkins' own container, when its hostname is not its id. "none": Jenkins is not
#                  in a container, and the folders are mounted by their paths.
#   CI_SHARE=home  For Docker before version 26, which cannot mount a part of a volume: the new
#                  container gets every volume of Jenkins' container instead. Everything that runs
#                  in it can then read Jenkins' secrets.
#   CI_CACHE       A name for the folder of downloaded packages (lower-case letters, digits, -).
#                  NuGet does not check a package again once it is in that folder, so what one
#                  job put there is what the next one runs: a job, or a job's branches, that
#                  others must not be able to reach gets a name of its own.
set -eu

usage() {
  echo "Usage: sh deploy/jenkins/in-container.sh [--docker] [--network <name>] [--env <NAME>]... <image> <command> [argument]..." >&2
  exit 2
}
fail() {
  echo "in-container.sh: $1" >&2
  exit 1
}

use_docker=no
network=
names=
while [ $# -gt 0 ]; do
  case "$1" in
    --docker) use_docker=yes; shift ;;
    --network) [ $# -ge 2 ] || usage; network="$2"; shift 2 ;;
    --env) [ $# -ge 2 ] || usage; names="$names $2"; shift 2 ;;
    --) shift; break ;;
    -*) echo "in-container.sh: unknown option $1" >&2; usage ;;
    *) break ;;
  esac
done
[ $# -ge 2 ] || usage

here="$(cd "$(dirname "$0")" && pwd)"
workspace="${WORKSPACE:-$(pwd)}"
image="$1"
shift

case "$image" in
  tools | dotnet)
    # Named after the Dockerfile: a changed file is a new image, and two branches never share a wrong one.
    stage="$image"
    image="senic-ci-$stage:$(sha256sum "$here/Dockerfile" | cut -c1-12)"
    if ! docker image inspect "$image" > /dev/null 2>&1; then
      echo "Building $image from deploy/jenkins/Dockerfile" >&2
      docker build --quiet --target "$stage" --tag "$image" - < "$here/Dockerfile" >&2
    fi
    ;;
esac

# From here on "$@" is what docker run gets after its options: each option is put in front of it.
set -- "$image" "$@"

for name in $names; do set -- --env "$name" "$@"; done
[ -z "$network" ] || set -- --network "$network" "$@"

if [ "$use_docker" = yes ]; then
  # DOCKER_SOCKET is for the tests. Jenkins and the host have the socket at the same path.
  socket="${DOCKER_SOCKET:-/var/run/docker.sock}"
  [ -e "$socket" ] || fail "there is no Docker socket at $socket."
  # The user of the container is not root: it joins the group that may use the socket.
  set -- --volume "$socket:/var/run/docker.sock" --group-add "$(stat -c %g "$socket")" "$@"
fi

container="${CI_CONTAINER:-}"
if [ -z "$container" ]; then
  if [ -f /.dockerenv ]; then container="$(hostname)"; else container=none; fi
fi

# What the command gets. "<workspace>@tmp" is where Jenkins keeps a run's temporary files, such as
# a registry sign-in.
folders="$workspace
${workspace}@tmp"
cache="${JENKINS_HOME:+$JENKINS_HOME/caches/senic-ci}"
case "${CI_CACHE:-}" in
  '') ;;
  *[!a-z0-9-]*) fail "CI_CACHE is \"$CI_CACHE\". It may have lower-case letters, digits and - only." ;;
  *) cache="${cache:+$cache/$CI_CACHE}" ;;
esac
if [ -n "$cache" ]; then
  mkdir -p "$cache/npm" "$cache/nuget"
  set -- --env "npm_config_cache=$cache/npm" --env "NUGET_PACKAGES=$cache/nuget" "$@"
  folders="$folders
$cache"
fi
mkdir -p "${workspace}@tmp"

mounts=
if [ "$container" != none ] && [ "${CI_SHARE:-}" != home ]; then
  mounts="$(docker inspect --format '{{range .Mounts}}{{.Type}}|{{.Name}}|{{.Source}}|{{.Destination}}{{println}}{{end}}' "$container")" \
    || fail "Docker does not know a container \"$container\". Set CI_CONTAINER to Jenkins' own container."
fi

# Prints the --mount that puts folder $1 at the same path in the new container: the part of the
# volume (or of the host's folder) of Jenkins' container it is in. The deepest one that holds it.
mount_of() {
  found=no
  deepest=
  while IFS='|' read -r type name source destination; do
    [ -n "$destination" ] || continue
    case "$1/" in
      "${destination%/}/"*)
        if [ "$found" = no ] || [ ${#destination} -gt ${#deepest} ]; then
          found=yes
          deepest="$destination"
          deepest_type="$type"
          deepest_name="$name"
          deepest_source="$source"
        fi
        ;;
    esac
  done << EOF
$mounts
EOF
  [ "$found" = yes ] || fail "$1 is not on a volume of container \"$container\", so another container cannot be given it."
  inside="${1#"${deepest%/}"}"
  inside="${inside#/}"
  case "$deepest_type" in
    volume) echo "type=volume,source=$deepest_name,destination=$1${inside:+,volume-subpath=$inside}" ;;
    bind) echo "type=bind,source=${deepest_source%/}${inside:+/$inside},destination=$1" ;;
    *) fail "$1 is on a mount of type \"$deepest_type\", which another container cannot be given." ;;
  esac
}

if [ "$container" != none ] && [ "${CI_SHARE:-}" = home ]; then
  set -- --volumes-from "$container" "$@"
else
  # A variable of its own: while this loop reads its lines, "$@" is being built.
  remaining="$folders"
  while [ -n "$remaining" ]; do
    folder="${remaining%%
*}"
    case "$remaining" in
      *"
"*) remaining="${remaining#*
}" ;;
      *) remaining= ;;
    esac
    # A comma separates the parts of a --mount.
    case "$folder" in *,*) fail "the folder $folder has a comma in its name, which cannot be mounted." ;; esac
    if [ "$container" = none ]; then
      set -- --mount "type=bind,source=$folder,destination=$folder" "$@"
    else
      # mount_of runs in a shell of its own: its failure has to be passed on here.
      part="$(mount_of "$folder")" || exit 1
      set -- --mount "$part" "$@"
    fi
  done
fi

# --init: when Jenkins stops the run, the command in the container stops with it.
exec docker run --rm --init \
  --user "$(id -u):$(id -g)" \
  --workdir "$(pwd)" \
  --env HOME=/tmp --env CI=true \
  --env DOTNET_CLI_HOME=/tmp --env DOTNET_NOLOGO=1 --env DOTNET_CLI_TELEMETRY_OPTOUT=1 \
  "$@"
