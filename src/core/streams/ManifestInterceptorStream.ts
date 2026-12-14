/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { KEL_MANIFEST_END, DEFAULT_MAX_MANIFEST_BYTES } from '../constants.js'
import { PathValidator, type IVFSAdapter } from '../PathValidator.js'
import {
  extractPreMatterManifest,
  type PreMatterManifest,
} from '../parsers/ParserUtils.js'
import { ManifestSizeExceededError, SecurityViolation } from '../errors.js'

function findByteSequence(
  haystack: Uint8Array,
  needle: Uint8Array,
  maxSearchEnd: number
): number {
  const limit = Math.min(haystack.byteLength, maxSearchEnd) - needle.byteLength
  for (let i = 0; i <= limit; i++) {
    let matched = true
    for (let j = 0; j < needle.byteLength; j++) {
      if (haystack[i + j] !== needle[j]) {
        matched = false
        break
      }
    }
    if (matched) return i
  }
  return -1
}

export interface ManifestInterceptorOptions {
  rootDir?: string
  vfsAdapter?: IVFSAdapter
  maxManifestBytes?: number
  batchSize?: number
  onManifestParsed?: (manifest: PreMatterManifest) => void
}

/**
 * Intercepts incoming stream chunks at the front of the read pipeline to validate
 * Pre-Matter KEL Manifest boundaries before any payload bytes are flushed downstream.
 *
 * Employs:
 * - Strict MAX_MANIFEST_BYTES circuit breaker against preamble flood attacks.
 * - Bounded asynchronous VFS validation (batch size 64) to prevent EMFILE exhaustion.
 * - Instant stream destruction (controller.error) upon security or path traversal violations.
 * - Zero-overhead passthrough transition once the manifest is validated.
 */
export class ManifestInterceptorStream extends TransformStream<
  Uint8Array,
  Uint8Array
> {
  constructor(options?: ManifestInterceptorOptions) {
    let state: 'INTERCEPTING' | 'PASSTHROUGH' = 'INTERCEPTING'
    const rootDir = options?.rootDir ?? '.'
    const vfsAdapter = options?.vfsAdapter
    const maxManifestBytes =
      options?.maxManifestBytes ?? DEFAULT_MAX_MANIFEST_BYTES
    const batchSize = Math.max(1, Math.floor(options?.batchSize ?? 64))
    const onManifestParsed = options?.onManifestParsed

    const decoder = new TextDecoder('utf-8')
    const encoder = new TextEncoder()
    const endMarkerBytes = encoder.encode(KEL_MANIFEST_END)
    const bufferedChunks: Uint8Array[] = []
    let accumulatedBytes = 0

    super({
      async transform(chunk, controller) {
        if (state === 'PASSTHROUGH') {
          controller.enqueue(chunk)
          return
        }

        // 1. Interception Accumulation
        accumulatedBytes += chunk.byteLength

        bufferedChunks.push(chunk)

        // 2. Concatenate buffer and scan raw bytes for KEL_MANIFEST_END
        let totalBuffer: Uint8Array
        if (bufferedChunks.length === 1) {
          totalBuffer = bufferedChunks[0]
        } else {
          totalBuffer = new Uint8Array(accumulatedBytes)
          let offset = 0
          for (const part of bufferedChunks) {
            totalBuffer.set(part, offset)
            offset += part.byteLength
          }
        }

        // Cap scan window to maxManifestBytes so oversized payload chunks don't waste CPU
        const endMarkerByteIndex = findByteSequence(
          totalBuffer,
          endMarkerBytes,
          maxManifestBytes
        )

        if (endMarkerByteIndex === -1) {
          if (accumulatedBytes > maxManifestBytes) {
            bufferedChunks.length = 0
            controller.error(
              new ManifestSizeExceededError(
                `Security Violation: Manifest preamble size exceeded threshold of ${maxManifestBytes} bytes`
              )
            )
            return
          }
          // Still waiting for complete Pre-Matter Header
          return
        }

        // 3. Compute exact byte boundary for Manifest Header vs. Payload
        const markerEndByte = endMarkerByteIndex + endMarkerBytes.byteLength
        let headerCutByteIndex = markerEndByte
        if (
          totalBuffer[markerEndByte] === 0x0d &&
          totalBuffer[markerEndByte + 1] === 0x0a
        ) {
          headerCutByteIndex = markerEndByte + 2
        } else if (totalBuffer[markerEndByte] === 0x0a) {
          headerCutByteIndex = markerEndByte + 1
        }

        if (headerCutByteIndex > maxManifestBytes) {
          bufferedChunks.length = 0
          controller.error(
            new ManifestSizeExceededError(
              `Security Violation: Manifest preamble size exceeded threshold of ${maxManifestBytes} bytes`
            )
          )
          return
        }

        const manifestHeader = decoder.decode(
          totalBuffer.subarray(0, headerCutByteIndex)
        )
        const manifest = extractPreMatterManifest(manifestHeader)

        if (!manifest) {
          controller.error(
            new SecurityViolation(
              'Security Violation: Malformed Pre-Matter Manifest header detected'
            )
          )
          return
        }

        if (onManifestParsed) {
          onManifestParsed(manifest)
        }

        // 4. Bounded Asynchronous VFS Sandboxing (EMFILE Protection)
        try {
          const entries = manifest.entries
          for (let i = 0; i < entries.length; i += batchSize) {
            const batch = entries.slice(i, i + batchSize)
            await Promise.all(
              batch.map((entry) =>
                PathValidator.resolveAndJailAsync(
                  entry.path,
                  rootDir,
                  vfsAdapter
                )
              )
            )
          }
        } catch (err) {
          controller.error(err)
          return
        }

        // 5. Activate Zero-Overhead Passthrough
        state = 'PASSTHROUGH'
        bufferedChunks.length = 0 // Discard buffer for V8 GC

        // 6. Enqueue exact remaining payload bytes (immune to BOM / UTF-8 round-trip drift)
        if (totalBuffer.byteLength > headerCutByteIndex) {
          const remainder = totalBuffer.subarray(headerCutByteIndex)
          controller.enqueue(remainder)
        }
      },

      flush(controller) {
        if (state === 'INTERCEPTING' && accumulatedBytes > 0) {
          controller.error(
            new SecurityViolation(
              'Security Violation: Stream ended prematurely without KEL_MANIFEST_END delimiter'
            )
          )
        }
      },
    })
  }
}
