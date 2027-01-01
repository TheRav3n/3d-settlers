#!/bin/bash
# Builds the page and deploys it together with the rooms as one worker.
# Not normally needed: every push to main is deployed by Cloudflare.
set -e
cd "$(dirname "$0")/.."
npm run deploy
