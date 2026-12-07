#!/bin/bash
set -e
cd "$(dirname "$0")/.."
node scripts/reset-admin-password.cjs "$1"
