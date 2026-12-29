#!/bin/sh
# Prints a new login link of the deployed agent. Older links and web sessions stop working; paired phones stay.
# Usage: scripts/login-link.sh SPRITE
set -eu
sprite="${1:?usage: scripts/login-link.sh SPRITE}"
public_url=$(fly sprites info "$sprite" | sed -n 's/^URL: *//p')
fly sprites exec -s "$sprite" -- sh /home/sprite/on-sprite.sh login-link "$public_url"
