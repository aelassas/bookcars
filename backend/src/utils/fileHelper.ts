import path from 'node:path'
import asyncFs from 'node:fs/promises'
import * as helper from './helper'
import * as logger from './logger'

/**
 * Resolve a filename against a base directory while preventing path traversal.
 * Returns null if the filename contains null bytes, directory separators,
 * Windows drive-letter prefixes, or escapes baseDir.
 *
 * @param {string} baseDir
 * @param {string} filename
 * @returns {(string | null)}
 */
export const resolveSafeFilePath = (baseDir: string, filename: string): string | null => {
  if (
    !filename
    || typeof filename !== 'string'
    || filename.includes('\0')
    || /[\\/]/.test(filename)
    || /^[a-zA-Z]:/.test(filename)
  ) {
    return null
  }
  if (filename === '.' || filename === '..' || path.basename(filename) !== filename) {
    return null
  }
  const resolvedBase = path.resolve(baseDir)
  const targetPath = path.resolve(resolvedBase, filename)
  if (!targetPath.startsWith(resolvedBase + path.sep)) {
    return null
  }
  return targetPath
}

/**
 * Safely delete a file within a base directory, logging a warning if the path is unsafe.
 *
 * @async
 * @param {string} baseDir
 * @param {(string | null | undefined)} filename
 * @param {string} context
 * @returns {Promise<void>}
 */
export const safeUnlink = async (
  baseDir: string,
  filename: string | null | undefined,
  context: string,
) => {
  if (!filename) {
    return
  }
  const targetPath = resolveSafeFilePath(baseDir, filename)
  if (!targetPath) {
    logger.warn(`[${context}] Blocked unsafe file deletion path: ${filename}`)
    return
  }
  try {
    if (await helper.pathExists(targetPath)) {
      await asyncFs.unlink(targetPath)
    }
  } catch (err) {
    const code = err instanceof Error && 'code' in err ? err.code : undefined
    if (code !== 'ENOENT') {
      logger.warn(`[${context}] Failed to delete file: ${targetPath}`, err)
    }
  }
}
