#!/bin/sh
# Copy an example into a fresh git repository: examples/setup.sh <example> <destination>
set -eu
here=$(cd "$(dirname "$0")" && pwd)
name=${1:?usage: setup.sh <example> <destination>}
dest=${2:?usage: setup.sh <example> <destination>}
[ -d "$here/$name" ] || { echo "no example named $name" >&2; exit 1; }
[ ! -e "$dest" ] || { echo "$dest already exists" >&2; exit 1; }
mkdir -p "$dest"
cp -R "$here/$name/." "$dest/"
cd "$dest"
git init -q
git add -A
git -c user.name=example -c user.email=example@localhost -c commit.gpgsign=false commit -q -m "example: $name"
echo "ready: $dest"
