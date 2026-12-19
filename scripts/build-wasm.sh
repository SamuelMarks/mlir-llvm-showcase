#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception
#
# Reproducible cross-repository WebAssembly build, Binaryen size optimization,
# structural WASM header verification, < 3 MiB budget enforcement, and
# public/wasm/manifest.json generator for Passglass.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
OUT_DIR="${REPO_ROOT}/public/wasm"
MANIFEST_PATH="${OUT_DIR}/manifest.json"
MAX_WASM_BYTES=3145728
MAX_ROOK_UNCOMPRESSED_BYTES=5242880

export PATH="/usr/local/bin:${PATH}"

ONLY_TARGET="all"
for arg in "$@"; do
  case "${arg}" in
    --only=rook)
      ONLY_TARGET="rook"
      ;;
    --only=olang)
      ONLY_TARGET="olang"
      ;;
    --only=coblang)
      ONLY_TARGET="coblang"
      ;;
    --help|-h)
      printf 'Usage: %s [--only=rook|--only=olang|--only=coblang]\n' "$0"
      exit 0
      ;;
    *)
      printf 'Error: unsupported argument "%s" (expected --only=rook|--only=olang|--only=coblang)\n' "${arg}" >&2
      exit 1
      ;;
  esac
done

mkdir -p "${OUT_DIR}"

resolve_wasm_opt() {
  if command -v wasm-opt >/dev/null 2>&1; then
    command -v wasm-opt
    return 0
  fi
  local cache_root="${REPO_ROOT}/../coblang/.wasm-cache/binaryen"
  if [[ -d "${cache_root}" ]]; then
    local found=""
    found="$(find "${cache_root}" -type f -name wasm-opt -perm -111 2>/dev/null | head -n 1 || true)"
    if [[ -n "${found}" ]]; then
      printf '%s\n' "${found}"
      return 0
    fi
  fi
  return 1
}

WASM_OPT_BIN=""
if WASM_OPT_BIN="$(resolve_wasm_opt)"; then
  printf '[passglass:wasm] Using Binaryen optimizer: %s\n' "${WASM_OPT_BIN}"
else
  printf '[passglass:wasm] Binaryen wasm-opt not found; skipping post-link wasm-opt pass.\n'
fi

query_cargo_meta() {
  local cargo_toml="$1"
  local pkg_name="$2"
  local field="$3"
  cargo metadata --manifest-path "${cargo_toml}" --format-version 1 --no-deps | \
    node -e '
      const fs = require("node:fs");
      const meta = JSON.parse(fs.readFileSync(0, "utf8"));
      const pkgName = process.argv[1];
      const field = process.argv[2];
      if (field === "target_directory") {
        process.stdout.write(String(meta.target_directory));
      } else if (field === "version") {
        const pkg = meta.packages.find((p) => p.name === pkgName);
        if (!pkg) {
          process.exit(1);
        }
        process.stdout.write(String(pkg.version));
      }
    ' "${pkg_name}" "${field}"
}

validate_wasm_header_and_budget() {
  local wasm_file="$1"
  local label="$2"
  local raw_limit="$3"
  local wire_limit="$4"
  node -e '
    const fs = require("node:fs");
    const zlib = require("node:zlib");
    const file = process.argv[1];
    const label = process.argv[2];
    const maxRawBytes = Number(process.argv[3]);
    const maxWireBytes = Number(process.argv[4]);
    const buf = fs.readFileSync(file);
    if (buf.length < 8) {
      console.error("[passglass:wasm] " + label + ": file too short (" + String(buf.length) + " bytes)");
      process.exit(1);
    }
    const expected = [0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00];
    for (let i = 0; i < expected.length; i += 1) {
      if (buf[i] !== expected[i]) {
        console.error("[passglass:wasm] " + label + ": invalid WASM magic/version header at byte " + String(i));
        process.exit(1);
      }
    }
    const gzLen = zlib.gzipSync(buf, { level: 9 }).length;
    if (buf.length >= maxRawBytes) {
      console.error("[passglass:wasm] " + label + ": raw size " + String(buf.length) + " bytes exceeds budget (< " + String(maxRawBytes) + " bytes)");
      process.exit(1);
    }
    if (gzLen >= maxWireBytes) {
      console.error("[passglass:wasm] " + label + ": gzip wire size " + String(gzLen) + " bytes exceeds budget (< " + String(maxWireBytes) + " bytes)");
      process.exit(1);
    }
    process.stdout.write(String(gzLen));
  ' "${wasm_file}" "${label}" "${raw_limit}" "${wire_limit}"
}

compute_sha256() {
  local file_path="$1"
  if command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "${file_path}" | awk '{print $1}'
  else
    sha256sum "${file_path}" | awk '{print $1}'
  fi
}

update_manifest_entry() {
  local lang_id="$1"
  local crate_name="$2"
  local file_name="$3"
  local version="$4"
  local git_sha="$5"
  local byte_size="$6"
  local gzip_size="$7"
  local sha256_hex="$8"

  node -e '
    const fs = require("node:fs");
    const [manifestPath, langId, crateName, fileName, version, gitSha, byteSizeRaw, gzipSizeRaw, sha256] =
      process.argv.slice(1);
    let doc = {
      schemaVersion: 1,
      abiVersion: 1,
      generatedAt: new Date().toISOString(),
      compilers: {},
    };
    if (fs.existsSync(manifestPath)) {
      try {
        const prev = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
        if (prev && typeof prev === "object" && prev.compilers && typeof prev.compilers === "object") {
          doc.compilers = prev.compilers;
        }
      } catch {
        // Re-initialize cleanly on malformed prior manifest.
      }
    }
    doc.generatedAt = new Date().toISOString();
    doc.compilers[langId] = {
      language: langId,
      crateName,
      wasmFile: fileName,
      url: "/wasm/" + fileName,
      abiVersion: 1,
      version,
      gitCommit: gitSha,
      byteLength: Number(byteSizeRaw),
      gzipByteLength: Number(gzipSizeRaw),
      sha256,
    };
    fs.writeFileSync(manifestPath, JSON.stringify(doc, null, 2) + "\n", "utf8");
  ' "${MANIFEST_PATH}" "${lang_id}" "${crate_name}" "${file_name}" "${version}" "${git_sha}" "${byte_size}" "${gzip_size}" "${sha256_hex}"
}

build_single_compiler() {
  local lang_id="$1"
  local repo_rel="$2"
  local pkg_name="$3"
  local profile_flag="$4"
  local profile_dir="$5"
  local wasm_filename="$6"
  local raw_budget="$7"

  local repo_dir="${REPO_ROOT}/${repo_rel}"
  local cargo_toml="${repo_dir}/Cargo.toml"
  if [[ ! -f "${cargo_toml}" ]]; then
    printf 'Error: sibling manifest not found at %s\n' "${cargo_toml}" >&2
    exit 1
  fi

  printf '[passglass:wasm] Building %s (%s) from %s ...\n' "${wasm_filename}" "${pkg_name}" "${repo_rel}"
  if [[ "${profile_flag}" == "--release" ]]; then
    CARGO_PROFILE_RELEASE_OPT_LEVEL=z \
    CARGO_PROFILE_RELEASE_LTO=fat \
    CARGO_PROFILE_RELEASE_CODEGEN_UNITS=1 \
    CARGO_PROFILE_RELEASE_PANIC=abort \
    CARGO_PROFILE_RELEASE_STRIP=symbols \
    CARGO_PROFILE_RELEASE_DEBUG=0 \
      cargo build --manifest-path "${cargo_toml}" -p "${pkg_name}" --lib --target wasm32-unknown-unknown --release
  else
    cargo build --manifest-path "${cargo_toml}" -p "${pkg_name}" --lib --target wasm32-unknown-unknown --profile "${profile_flag}"
  fi

  local target_dir=""
  target_dir="$(query_cargo_meta "${cargo_toml}" "${pkg_name}" "target_directory")"
  local raw_wasm="${target_dir}/wasm32-unknown-unknown/${profile_dir}/${wasm_filename}"
  if [[ ! -f "${raw_wasm}" ]]; then
    printf 'Error: expected emitted WASM binary not found at %s\n' "${raw_wasm}" >&2
    exit 1
  fi

  local staged_wasm="${OUT_DIR}/${wasm_filename}"
  if [[ -n "${WASM_OPT_BIN}" ]]; then
    "${WASM_OPT_BIN}" -Oz \
      --strip-debug \
      --strip-producers \
      --enable-simd \
      --enable-tail-call \
      --enable-bulk-memory \
      --enable-sign-ext \
      --enable-mutable-globals \
      --enable-nontrapping-float-to-int \
      --enable-reference-types \
      --enable-multivalue \
      "${raw_wasm}" -o "${staged_wasm}"
  else
    cp "${raw_wasm}" "${staged_wasm}"
  fi

  local gzip_size=""
  gzip_size="$(validate_wasm_header_and_budget "${staged_wasm}" "${wasm_filename}" "${raw_budget}" "${MAX_WASM_BYTES}")"

  local version=""
  version="$(query_cargo_meta "${cargo_toml}" "${pkg_name}" "version")"
  local git_sha="unknown"
  if git -C "${repo_dir}" rev-parse --verify HEAD >/dev/null 2>&1; then
    git_sha="$(git -C "${repo_dir}" rev-parse HEAD)"
  fi
  local byte_size=""
  byte_size="$(wc -c < "${staged_wasm}" | tr -d '[:space:]')"
  local sha256_hex=""
  sha256_hex="$(compute_sha256 "${staged_wasm}")"

  update_manifest_entry "${lang_id}" "${pkg_name}" "${wasm_filename}" "${version}" "${git_sha}" "${byte_size}" "${gzip_size}" "${sha256_hex}"
  printf '[passglass:wasm] Staged %s (raw=%s B, gzip=%s B, sha256=%s)\n' "${wasm_filename}" "${byte_size}" "${gzip_size}" "${sha256_hex}"
}

if [[ "${ONLY_TARGET}" == "all" || "${ONLY_TARGET}" == "rook" ]]; then
  build_single_compiler "rook" "../rook" "rook-wasm" "wasm-size" "wasm-size" "rook_wasm.wasm" "${MAX_ROOK_UNCOMPRESSED_BYTES}"
fi

if [[ "${ONLY_TARGET}" == "all" || "${ONLY_TARGET}" == "olang" ]]; then
  build_single_compiler "olang" "../olang" "olang-frontend-wasm" "--release" "release" "olang_frontend_wasm.wasm" "${MAX_WASM_BYTES}"
fi

if [[ "${ONLY_TARGET}" == "all" || "${ONLY_TARGET}" == "coblang" ]]; then
  build_single_compiler "coblang" "../coblang" "coblang-wasm" "--release" "release" "coblang_wasm.wasm" "${MAX_WASM_BYTES}"
fi

printf '[passglass:wasm] Manifest updated at %s\n' "${MANIFEST_PATH}"
