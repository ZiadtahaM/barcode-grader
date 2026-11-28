# Rebuilds bench/corpus on Linux (x86_64 or arm64) from pinned inputs. From the repository root:
#
#   docker build -t barcode-corpus bench/gen && docker run --rm -v "$PWD":/repo:ro barcode-corpus
#
# It builds the corpus inside the container and compares it with the committed one
# (bench/compare/dataset.mjs --check); the exit status is 0 only if all 387 files and manifest.json
# are byte-identical. To keep the files, add  -v "$PWD/out":/out -e BENCH_OUT=/out . To choose the
# architecture, add  --platform linux/amd64  or  --platform linux/arm64  to both commands (both give
# the same bytes as each other and as macOS arm64). See bench/gen/README.md.

FROM node:24.22.3-bookworm-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530 AS node
# bwip-js encodes the GS1-128, DataBar, QR and Data Matrix symbols: the version in package-lock.json
RUN npm install --prefix /opt/tools --no-audit --no-fund --ignore-scripts bwip-js@4.11.4

FROM python:3.13.18-slim-bookworm@sha256:f0fa218d5b06f9b9235024fa061cde2cb141f726de52134471053d2d9b5324a3
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /opt/tools /opt/tools
COPY requirements.txt /opt/requirements.txt
RUN pip install --no-cache-dir --only-binary=:all: -r /opt/requirements.txt
ENV BENCH_TOOLS=/opt/tools BENCH_OUT=/tmp/corpus PYTHONDONTWRITEBYTECODE=1
WORKDIR /repo
CMD ["sh", "-c", "python -I bench/gen/build.py && node bench/compare/dataset.mjs --check \"$BENCH_OUT\""]
