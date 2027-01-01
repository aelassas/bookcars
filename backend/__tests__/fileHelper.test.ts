import path from 'node:path'
import os from 'node:os'
import asyncFs from 'node:fs/promises'
import { jest } from '@jest/globals'

const mockWarn = jest.fn()

jest.unstable_mockModule('../src/utils/logger', () => ({
  info: jest.fn(),
  warn: mockWarn,
  error: jest.fn(),
  debug: jest.fn(),
}))

const fileHelper = await import('../src/utils/fileHelper')
const helper = await import('../src/utils/helper')

describe('fileHelper', () => {
  let tempDir: string

  beforeEach(async () => {
    jest.clearAllMocks()
    tempDir = await asyncFs.mkdtemp(path.join(os.tmpdir(), 'bookcars-filehelper-'))
  })

  afterEach(async () => {
    jest.restoreAllMocks()
    await asyncFs.rm(tempDir, { recursive: true, force: true })
  })

  describe('resolveSafeFilePath', () => {
    it('should resolve a valid filename inside baseDir', () => {
      const result = fileHelper.resolveSafeFilePath(tempDir, 'car-image.jpg')
      expect(result).toBe(path.join(path.resolve(tempDir), 'car-image.jpg'))
    })

    it('should reject empty or non-string filenames', () => {
      expect(fileHelper.resolveSafeFilePath(tempDir, '')).toBeNull()
      expect(fileHelper.resolveSafeFilePath(tempDir, null as unknown as string)).toBeNull()
      expect(fileHelper.resolveSafeFilePath(tempDir, undefined as unknown as string)).toBeNull()
      expect(fileHelper.resolveSafeFilePath(tempDir, 123 as unknown as string)).toBeNull()
    })

    it('should reject filenames containing null bytes', () => {
      expect(fileHelper.resolveSafeFilePath(tempDir, 'image\0.jpg')).toBeNull()
    })

    it('should reject relative directory names and path separators', () => {
      expect(fileHelper.resolveSafeFilePath(tempDir, '.')).toBeNull()
      expect(fileHelper.resolveSafeFilePath(tempDir, '..')).toBeNull()
      expect(fileHelper.resolveSafeFilePath(tempDir, '../secret.jpg')).toBeNull()
      expect(fileHelper.resolveSafeFilePath(tempDir, '..\\secret.jpg')).toBeNull()
      expect(fileHelper.resolveSafeFilePath(tempDir, 'sub/image.jpg')).toBeNull()
      expect(fileHelper.resolveSafeFilePath(tempDir, 'sub\\image.jpg')).toBeNull()
      expect(fileHelper.resolveSafeFilePath(tempDir, '/etc/passwd')).toBeNull()
    })

    it('should reject Windows drive-letter prefixes across all platforms', () => {
      expect(fileHelper.resolveSafeFilePath(tempDir, 'C:')).toBeNull()
      expect(fileHelper.resolveSafeFilePath(tempDir, 'D:')).toBeNull()
      expect(fileHelper.resolveSafeFilePath(tempDir, 'c:')).toBeNull()
      expect(fileHelper.resolveSafeFilePath(tempDir, 'C:secret.jpg')).toBeNull()
      expect(fileHelper.resolveSafeFilePath(tempDir, 'D:secret.jpg')).toBeNull()
      expect(fileHelper.resolveSafeFilePath(tempDir, 'C:\\Windows\\System32\\cmd.exe')).toBeNull()
      expect(fileHelper.resolveSafeFilePath(tempDir, 'D:/secret.jpg')).toBeNull()
    })
  })

  describe('safeUnlink', () => {
    it('should return early without warning for null, undefined, or empty filename', async () => {
      const unlinkSpy = jest.spyOn(asyncFs, 'unlink')

      await fileHelper.safeUnlink(tempDir, null, 'test.context')
      await fileHelper.safeUnlink(tempDir, undefined, 'test.context')
      await fileHelper.safeUnlink(tempDir, '', 'test.context')

      expect(mockWarn).not.toHaveBeenCalled()
      expect(unlinkSpy).not.toHaveBeenCalled()
    })

    it('should block unsafe paths, log a warning, and not delete files outside baseDir', async () => {
      const outsideDir = await asyncFs.mkdtemp(path.join(os.tmpdir(), 'bookcars-outside-'))
      const outsideFile = path.join(outsideDir, 'secret.jpg')
      await asyncFs.writeFile(outsideFile, 'keep me')

      try {
        const relativeTraversal = path.relative(tempDir, outsideFile)
        await fileHelper.safeUnlink(tempDir, relativeTraversal, 'car.delete')

        expect(mockWarn).toHaveBeenCalledWith(
          `[car.delete] Blocked unsafe file deletion path: ${relativeTraversal}`,
        )
        expect(await helper.pathExists(outsideFile)).toBe(true)
      } finally {
        await asyncFs.rm(outsideDir, { recursive: true, force: true })
      }
    })

    it('should block Windows drive-relative paths in safeUnlink', async () => {
      await fileHelper.safeUnlink(tempDir, 'C:secret.jpg', 'car.delete')

      expect(mockWarn).toHaveBeenCalledWith(
        '[car.delete] Blocked unsafe file deletion path: C:secret.jpg',
      )
    })

    it('should delete an existing file inside baseDir', async () => {
      const filename = 'safe.jpg'
      const filePath = path.join(tempDir, filename)
      await asyncFs.writeFile(filePath, 'delete me')

      await fileHelper.safeUnlink(tempDir, filename, 'car.delete')

      expect(await helper.pathExists(filePath)).toBe(false)
      expect(mockWarn).not.toHaveBeenCalled()
    })

    it('should do nothing when the file does not exist inside baseDir', async () => {
      const unlinkSpy = jest.spyOn(asyncFs, 'unlink')

      await fileHelper.safeUnlink(tempDir, 'missing.jpg', 'car.delete')

      expect(unlinkSpy).not.toHaveBeenCalled()
      expect(mockWarn).not.toHaveBeenCalled()
    })

    it('should ignore ENOENT errors during unlink without logging a warning', async () => {
      const filename = 'race.jpg'
      const filePath = path.join(tempDir, filename)
      await asyncFs.writeFile(filePath, 'race condition')

      const enoentError = Object.assign(new Error('File not found'), { code: 'ENOENT' })
      jest.spyOn(asyncFs, 'unlink').mockRejectedValueOnce(enoentError)

      await fileHelper.safeUnlink(tempDir, filename, 'car.delete')

      expect(mockWarn).not.toHaveBeenCalled()
    })

    it('should log a warning for non-ENOENT errors during unlink', async () => {
      const filename = 'locked.jpg'
      const filePath = path.join(tempDir, filename)
      await asyncFs.writeFile(filePath, 'locked')

      const epermError = Object.assign(new Error('Operation not permitted'), { code: 'EPERM' })
      jest.spyOn(asyncFs, 'unlink').mockRejectedValueOnce(epermError)

      await fileHelper.safeUnlink(tempDir, filename, 'car.delete')

      expect(mockWarn).toHaveBeenCalledWith(
        `[car.delete] Failed to delete file: ${path.resolve(tempDir, filename)}`,
        epermError,
      )
    })
  })
})
