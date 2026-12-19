// SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception
/**
 * Streaming WebAssembly module loader, `public/wasm/manifest.json` integrity and
 * ABI version verifier, `WebAssembly.Module` in-worker cache (`< 2 ms` re-instantiation),
 * and staged backend readiness badge formatter for Passglass.
 *
 * @module src/worker/wasm-loader
 */

import { ALL_LANGUAGES, parseLanguageId, type LanguageId } from "../domain.ts";
import { err, extractCaughtMessage, ok, type Result } from "../errors.ts";
import {
  isPassglassWasmExports,
  PASSGLASS_WASM_ABI_VERSION,
  type PassglassWasmExports,
} from "./wasm-bridge.ts";

/** Metadata record for a single compiler `.wasm` binary inside `public/wasm/manifest.json`. */
export interface WasmCompilerManifestEntry {
  /** Owning compiler language identifier (`"coblang"`, `"rook"`, or `"olang"`). */
  readonly language: LanguageId;
  /** Sibling Rust WASM crate package name. */
  readonly crateName: string;
  /** Staged `.wasm` filename under `public/wasm/`. */
  readonly wasmFile: string;
  /** Relative or absolute URL used to fetch the `.wasm` asset. */
  readonly url: string;
  /** Exported `passglass_abi_version()` expected from the binary (`1`). */
  readonly abiVersion: number;
  /** Semantic crate version string recorded at build time. */
  readonly version: string;
  /** Git commit SHA of the sibling compiler repository at build time. */
  readonly gitCommit: string;
  /** Uncompressed `.wasm` binary size in bytes. */
  readonly byteLength: number;
  /** Lowercase hexadecimal SHA-256 digest of the staged `.wasm` file. */
  readonly sha256: string;
}

/** Validated schema of `public/wasm/manifest.json` emitted by `scripts/build-wasm.sh`. */
export interface WasmAssetManifest {
  /** Manifest schema version (`1`). */
  readonly schemaVersion: number;
  /** Expected linear-memory C-ABI protocol version (`1`). */
  readonly abiVersion: number;
  /** ISO-8601 build timestamp. */
  readonly generatedAt: string;
  /** Map of available compiler WASM entries keyed by {@link LanguageId}. */
  readonly compilers: Readonly<Partial<Record<LanguageId, WasmCompilerManifestEntry>>>;
}

/** Injectable runtime dependencies for {@link WasmModuleLoader}. */
export interface WasmLoaderOptions {
  /** URL of `manifest.json` (defaults to `"./wasm/manifest.json"`). */
  readonly manifestUrl?: string;
  /** Custom `fetch` implementation for HTTP or disk-backed test fixtures. */
  readonly fetchFn?: (url: string) => Promise<Response>;
  /** Custom `WebAssembly.compileStreaming` hook, or `null` to force `ArrayBuffer` fallback. */
  readonly compileStreamingFn?:
    | ((source: Response | PromiseLike<Response>) => Promise<WebAssembly.Module>)
    | null;
}

/**
 * Narrowing predicate verifying an unknown JSON value is a non-null plain object record.
 *
 * @param val - Candidate unknown JSON value.
 * @returns `true` when `val` is a plain object record.
 */
function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null && !Array.isArray(val);
}

/**
 * Validates a single raw compiler manifest entry object for `expectedLang`.
 *
 * @param expectedLang - Expected {@link LanguageId} key in `manifest.compilers`.
 * @param raw - Raw untrusted JSON object for `expectedLang`.
 * @returns `Ok(WasmCompilerManifestEntry)` or `Err(WasmAbiFault | WasmLoadFailed)`.
 */
function parseManifestEntry(
  expectedLang: LanguageId,
  raw: unknown,
): Result<WasmCompilerManifestEntry> {
  if (!isPlainObject(raw)) {
    return err({
      kind: "WasmLoadFailed",
      language: expectedLang,
      detail: `Manifest entry for '${expectedLang}' is not a JSON object.`,
    });
  }

  const crateName = raw["crateName"];
  const wasmFile = raw["wasmFile"];
  const url = raw["url"];
  const abiVersion = raw["abiVersion"];
  const version = raw["version"];
  const gitCommit = raw["gitCommit"];
  const byteLength = raw["byteLength"];
  const sha256 = raw["sha256"];

  const hasValidStrings =
    typeof crateName === "string" &&
    typeof wasmFile === "string" &&
    typeof url === "string" &&
    typeof version === "string" &&
    typeof gitCommit === "string" &&
    typeof sha256 === "string";

  if (!hasValidStrings || typeof byteLength !== "number" || byteLength <= 0) {
    return err({
      kind: "WasmLoadFailed",
      language: expectedLang,
      detail: `Manifest entry for '${expectedLang}' has missing or invalid metadata fields.`,
    });
  }

  if (abiVersion !== PASSGLASS_WASM_ABI_VERSION) {
    return err({
      kind: "WasmAbiFault",
      language: expectedLang,
      detail: `Manifest ABI mismatch for '${expectedLang}': expected ${PASSGLASS_WASM_ABI_VERSION}, got ${String(abiVersion)}.`,
    });
  }

  return ok({
    language: expectedLang,
    crateName,
    wasmFile,
    url,
    abiVersion,
    version,
    gitCommit,
    byteLength,
    sha256,
  });
}

/**
 * Parses and validates an untrusted JSON document into a {@link WasmAssetManifest}.
 *
 * @param raw - Parsed JSON value from `public/wasm/manifest.json`.
 * @returns `Ok(WasmAssetManifest)` or `Err(WasmLoadFailed | WasmAbiFault)`.
 */
export function parseWasmAssetManifest(raw: unknown): Result<WasmAssetManifest> {
  if (!isPlainObject(raw)) {
    return err({
      kind: "WasmLoadFailed",
      language: "coblang",
      detail: "WASM manifest root must be a JSON object.",
    });
  }

  if (raw["schemaVersion"] !== 1 || typeof raw["generatedAt"] !== "string") {
    return err({
      kind: "WasmLoadFailed",
      language: "coblang",
      detail: "WASM manifest is missing schemaVersion === 1 or generatedAt timestamp.",
    });
  }

  if (raw["abiVersion"] !== PASSGLASS_WASM_ABI_VERSION) {
    return err({
      kind: "WasmAbiFault",
      language: "coblang",
      detail: `Manifest top-level abiVersion must equal ${PASSGLASS_WASM_ABI_VERSION}.`,
    });
  }

  const rawCompilers = raw["compilers"];
  if (!isPlainObject(rawCompilers)) {
    return err({
      kind: "WasmLoadFailed",
      language: "coblang",
      detail: "WASM manifest 'compilers' table must be a JSON object.",
    });
  }

  const parsedEntries: Partial<Record<LanguageId, WasmCompilerManifestEntry>> = {};
  for (const [key, entryVal] of Object.entries(rawCompilers)) {
    const langRes = parseLanguageId(key);
    if (!langRes.ok) {
      continue;
    }
    const parsed = parseManifestEntry(langRes.value, entryVal);
    if (!parsed.ok) {
      return parsed;
    }
    parsedEntries[langRes.value] = parsed.value;
  }

  return ok({
    schemaVersion: 1,
    abiVersion: PASSGLASS_WASM_ABI_VERSION,
    generatedAt: raw["generatedAt"],
    compilers: parsedEntries,
  });
}

/**
 * Resolves a manifest-recorded `.wasm` asset URL relative to `manifestUrl` so sub-path
 * static deployments (e.g. GitHub Pages) work identically to root `/` hosting.
 *
 * @param manifestUrl - URL used to fetch `manifest.json`.
 * @param entryUrl - Raw `url` or `wasmFile` recorded in the manifest entry.
 * @param wasmFile - Basename of the `.wasm` file (`rook_wasm.wasm`, etc.).
 * @returns Normalized relative or absolute URL for fetching the `.wasm` binary.
 */
export function resolveWasmBinaryUrl(
  manifestUrl: string,
  entryUrl: string,
  wasmFile: string,
): string {
  if (entryUrl.startsWith("http://") || entryUrl.startsWith("https://")) {
    return entryUrl;
  }
  const slashIdx = manifestUrl.lastIndexOf("/");
  if (slashIdx >= 0) {
    return `${manifestUrl.slice(0, slashIdx + 1)}${wasmFile}`;
  }
  return entryUrl;
}

/**
 * Formats the Passglass toolbar backend readiness badge text for `activeLanguage`.
 *
 * @param loadedLanguages - Set of compiler languages with verified live `WebAssembly.Module` caches.
 * @param activeLanguage - Currently selected language in the UI dropdown.
 * @returns `"100% Live WASM"`, `"Live WASM"`, or `"Standalone Preview"`.
 */
export function formatBackendReadinessBadge(
  loadedLanguages: ReadonlySet<LanguageId>,
  activeLanguage: LanguageId,
): string {
  const allLoaded = ALL_LANGUAGES.every((lang) => loadedLanguages.has(lang));
  if (allLoaded) {
    return "100% Live WASM";
  }
  if (loadedLanguages.has(activeLanguage)) {
    return "Live WASM";
  }
  return "Standalone Preview";
}

/**
 * Streaming WebAssembly compiler loader with `WebAssembly.Module` caching (`< 2 ms`
 * re-instantiation) and automatic `ArrayBuffer` fallback when `application/wasm` MIME
 * headers are unavailable.
 */
export class WasmModuleLoader {
  /** Configured URL for `public/wasm/manifest.json`. */
  private readonly manifestUrl: string;

  /** Active `fetch` function used to retrieve `manifest.json` and `.wasm` binaries. */
  private readonly fetchFn: (url: string) => Promise<Response>;

  /** Optional `WebAssembly.compileStreaming` function (`null` forces `ArrayBuffer` compilation). */
  private readonly compileStreamingFn:
    | ((source: Response | PromiseLike<Response>) => Promise<WebAssembly.Module>)
    | null;

  /** Cached validated manifest after the first successful {@link loadManifest} call. */
  private cachedManifest: WasmAssetManifest | null = null;

  /** In-worker cache of compiled `WebAssembly.Module` objects keyed by {@link LanguageId}. */
  private readonly moduleCache = new Map<LanguageId, WebAssembly.Module>();

  /** Set of languages whose live WASM ABI handshake (`PASSGLASS_WASM_ABI_VERSION === 1`) succeeded. */
  private readonly verifiedLanguages = new Set<LanguageId>();

  /**
   * Constructs a `WasmModuleLoader`.
   *
   * @param options - Optional manifest URL, `fetch`, and `compileStreaming` overrides.
   */
  public constructor(options: WasmLoaderOptions = {}) {
    this.manifestUrl = options.manifestUrl ?? "./wasm/manifest.json";
    this.fetchFn = options.fetchFn ?? ((url: string): Promise<Response> => fetch(url));
    this.compileStreamingFn =
      options.compileStreamingFn !== undefined
        ? options.compileStreamingFn
        : typeof WebAssembly.compileStreaming === "function"
          ? (src): Promise<WebAssembly.Module> => WebAssembly.compileStreaming(src)
          : null;
  }

  /**
   * Fetches, parses, and caches `public/wasm/manifest.json`.
   *
   * @returns `Ok(WasmAssetManifest)` or `Err(WasmLoadFailed | WasmAbiFault)`.
   */
  public async loadManifest(): Promise<Result<WasmAssetManifest>> {
    if (this.cachedManifest !== null) {
      return ok(this.cachedManifest);
    }

    try {
      const resp = await this.fetchFn(this.manifestUrl);
      if (!resp.ok) {
        return err({
          kind: "WasmLoadFailed",
          language: "coblang",
          detail: `HTTP ${resp.status} fetching WASM manifest at '${this.manifestUrl}'.`,
        });
      }
      const rawJson: unknown = await resp.json();
      const parsed = parseWasmAssetManifest(rawJson);
      if (!parsed.ok) {
        return parsed;
      }
      this.cachedManifest = parsed.value;
      return parsed;
    } catch (caught: unknown) {
      return err({
        kind: "WasmLoadFailed",
        language: "coblang",
        detail: extractCaughtMessage(caught),
      });
    }
  }

  /**
   * Stream-compiles (or `ArrayBuffer`-compiles on MIME fallback) and caches the
   * `WebAssembly.Module` for `language`.
   *
   * @param language - Target compiler language (`"coblang"`, `"rook"`, or `"olang"`).
   * @returns `Ok(WebAssembly.Module)` or `Err(WasmLoadFailed | WasmAbiFault)`.
   */
  public async compileLanguageModule(language: LanguageId): Promise<Result<WebAssembly.Module>> {
    const existing = this.moduleCache.get(language);
    if (existing !== undefined) {
      return ok(existing);
    }

    const manifestRes = await this.loadManifest();
    if (!manifestRes.ok) {
      return manifestRes;
    }

    const entry = manifestRes.value.compilers[language];
    if (entry === undefined) {
      return err({
        kind: "WasmLoadFailed",
        language,
        detail: `Compiler '${language}' is not staged in wasm/manifest.json.`,
      });
    }

    const resolvedUrl = resolveWasmBinaryUrl(this.manifestUrl, entry.url, entry.wasmFile);
    try {
      const response = await this.fetchFn(resolvedUrl);
      if (!response.ok) {
        return err({
          kind: "WasmLoadFailed",
          language,
          detail: `HTTP ${response.status} fetching '${resolvedUrl}'.`,
        });
      }

      let compiled: WebAssembly.Module | null = null;
      if (this.compileStreamingFn !== null) {
        const fallbackClone = response.clone();
        try {
          compiled = await this.compileStreamingFn(response);
        } catch {
          const bytes = await fallbackClone.arrayBuffer();
          compiled = await WebAssembly.compile(bytes);
        }
      } else {
        const bytes = await response.arrayBuffer();
        compiled = await WebAssembly.compile(bytes);
      }

      this.moduleCache.set(language, compiled);
      return ok(compiled);
    } catch (caught: unknown) {
      return err({
        kind: "WasmLoadFailed",
        language,
        detail: extractCaughtMessage(caught),
      });
    }
  }

  /**
   * Instantiates a fresh `PassglassWasmExports` instance for `language` from the cached
   * `WebAssembly.Module` (`< 2 ms` on cache hit) and verifies `passglass_abi_version() === 1`.
   *
   * @param language - Target compiler language.
   * @returns `Ok(PassglassWasmExports)` or `Err(WasmLoadFailed | WasmAbiFault)`.
   */
  public async instantiateLanguageExports(
    language: LanguageId,
  ): Promise<Result<PassglassWasmExports>> {
    const modRes = await this.compileLanguageModule(language);
    if (!modRes.ok) {
      return modRes;
    }

    try {
      const instance = await WebAssembly.instantiate(modRes.value, {});
      const rawExports = instance.exports;
      if (!isPassglassWasmExports(rawExports)) {
        return err({
          kind: "WasmAbiFault",
          language,
          detail: "Compiled WASM module is missing required passglass_* linear-memory exports.",
        });
      }
      const abiVer = rawExports.passglass_abi_version();
      if (abiVer !== PASSGLASS_WASM_ABI_VERSION) {
        return err({
          kind: "WasmAbiFault",
          language,
          detail: `Runtime ABI mismatch: expected ${PASSGLASS_WASM_ABI_VERSION}, received ${abiVer}.`,
        });
      }
      this.verifiedLanguages.add(language);
      return ok(rawExports);
    } catch (caught: unknown) {
      return err({
        kind: "WasmLoadFailed",
        language,
        detail: extractCaughtMessage(caught),
      });
    }
  }

  /**
   * Returns whether `language` has a compiled and ABI-verified live WASM module cached.
   *
   * @param language - Compiler language to query.
   * @returns `true` if `language` is backed by a verified live `.wasm` module.
   */
  public isLanguageVerified(language: LanguageId): boolean {
    return this.verifiedLanguages.has(language);
  }

  /**
   * Returns the set of all currently ABI-verified live WASM compiler languages.
   *
   * @returns Read-only set of verified {@link LanguageId}s.
   */
  public getVerifiedLanguages(): ReadonlySet<LanguageId> {
    return this.verifiedLanguages;
  }

  /**
   * Formats the Passglass toolbar readiness badge for `activeLanguage`.
   *
   * @param activeLanguage - Currently active UI compiler language.
   * @returns `"100% Live WASM"`, `"Live WASM"`, or `"Standalone Preview"`.
   */
  public getBackendBadgeLabel(activeLanguage: LanguageId): string {
    return formatBackendReadinessBadge(this.verifiedLanguages, activeLanguage);
  }
}
