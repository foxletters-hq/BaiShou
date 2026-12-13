package expo.modules.baishouserver

import android.content.Context
import android.net.Uri
import java.io.File
import java.io.FileInputStream
import java.io.FileNotFoundException
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.security.SecureRandom
import java.util.UUID

/**
 * 移动端白守官方云文件级 E2EE 流式编排（64KB 缓冲）：
 * 负责沙盒 / 外部存储 / SAF 路径解析、OkHttp 流式下载 + SHA-256 严格前置校验、临时文件生命周期与原子落盘。
 */
internal object StreamingE2eeFileCrypto {
  const val STREAM_BUFFER_BYTES = StreamingAes256Gcm.STREAM_BUFFER_BYTES
  private const val AES_KEY_BYTES = StreamingAes256Gcm.AES_KEY_BYTES
  private const val GCM_IV_BYTES = StreamingAes256Gcm.GCM_IV_BYTES

  private val secureRandom = SecureRandom()

  data class DownloadDecryptResult(
    val plaintextByteLength: Long,
    val status: Int
  )

  fun bytesToLowerHex(bytes: ByteArray): String = StreamingAes256Gcm.bytesToLowerHex(bytes)

  fun decodeHexStrict(rawHex: String, expectedBytes: Int, label: String): ByteArray =
    StreamingAes256Gcm.decodeHexStrict(rawHex, expectedBytes, label)

  fun encryptStream(
    input: InputStream,
    output: OutputStream,
    dekBytes: ByteArray,
    ivBytes: ByteArray,
    readChunkBytes: Int = STREAM_BUFFER_BYTES,
    isCancelled: (() -> Boolean)? = null
  ): StreamingAes256Gcm.StreamEncryptResult =
    StreamingAes256Gcm.encryptStream(input, output, dekBytes, ivBytes, readChunkBytes, isCancelled)

  fun decryptStream(
    cipherInput: InputStream,
    plainOutput: OutputStream,
    dekBytes: ByteArray,
    ivBytes: ByteArray,
    readChunkBytes: Int = STREAM_BUFFER_BYTES,
    isCancelled: (() -> Boolean)? = null
  ): Long =
    StreamingAes256Gcm.decryptStream(
      cipherInput,
      plainOutput,
      dekBytes,
      ivBytes,
      readChunkBytes,
      isCancelled
    )

  private fun normalizeSha256Hex(rawHex: String): String {
    val cleaned = rawHex.trim().lowercase()
    if (cleaned.length != 64) {
      throw IllegalArgumentException("Invalid expectedSha256Hex length: ${cleaned.length}")
    }
    for (ch in cleaned) {
      if (Character.digit(ch, 16) < 0) {
        throw IllegalArgumentException("Invalid expectedSha256Hex character: $ch")
      }
    }
    return cleaned
  }

  private fun copyStream64k(input: InputStream, output: OutputStream) {
    val buf = ByteArray(STREAM_BUFFER_BYTES)
    var n: Int
    while (input.read(buf).also { n = it } != -1) {
      if (n > 0) output.write(buf, 0, n)
    }
    output.flush()
  }

  internal fun promoteRegularFileAtomic(tempPlainFile: File, destFile: File) {
    destFile.parentFile?.mkdirs()
    if (tempPlainFile.renameTo(destFile)) {
      return
    }
    val siblingTmp = File(
      destFile.parentFile ?: tempPlainFile.parentFile,
      ".baishou_e2ee_${UUID.randomUUID()}.tmp"
    )
    try {
      FileInputStream(tempPlainFile).use { input ->
        FileOutputStream(siblingTmp).use { output ->
          copyStream64k(input, output)
          try {
            output.fd.sync()
          } catch (_: Throwable) {
            // 部分文件系统不支持 fsync，忽略即可
          }
        }
      }
      if (siblingTmp.renameTo(destFile)) {
        return
      }
      if (destFile.exists()) {
        destFile.delete()
      }
      if (siblingTmp.renameTo(destFile)) {
        return
      }
      FileInputStream(siblingTmp).use { input ->
        FileOutputStream(destFile).use { output ->
          copyStream64k(input, output)
        }
      }
    } finally {
      if (siblingTmp.exists()) {
        siblingTmp.delete()
      }
      if (tempPlainFile.exists()) {
        tempPlainFile.delete()
      }
    }
  }

  internal fun encryptRegularFile(
    srcFile: File,
    destCipherFile: File,
    dekHex: String,
    fixedIvHexForTest: String? = null
  ): StreamingAes256Gcm.StreamEncryptResult {
    if (!srcFile.exists() || srcFile.isDirectory) {
      throw FileNotFoundException(srcFile.absolutePath)
    }
    val dekBytes = decodeHexStrict(dekHex, AES_KEY_BYTES, "DEK")
    val ivBytes = if (fixedIvHexForTest != null) {
      decodeHexStrict(fixedIvHexForTest, GCM_IV_BYTES, "IV")
    } else {
      ByteArray(GCM_IV_BYTES).also { secureRandom.nextBytes(it) }
    }
    destCipherFile.parentFile?.mkdirs()
    var succeeded = false
    try {
      FileInputStream(srcFile).use { input ->
        FileOutputStream(destCipherFile).use { output ->
          val res = encryptStream(input, output, dekBytes, ivBytes)
          succeeded = true
          return res
        }
      }
    } finally {
      if (!succeeded && destCipherFile.exists()) {
        destCipherFile.delete()
      }
    }
  }

  private fun downloadVerifyAndDecryptWithPromotion(
    cacheDir: File,
    downloadUrl: String,
    dekBytes: ByteArray,
    ivBytes: ByteArray,
    expectedShaNorm: String,
    headers: Map<String, String>?,
    cancelKeyPath: String,
    onProgress: ((Long, Long) -> Unit)?,
    promotePlainTemp: (File) -> Unit
  ): DownloadDecryptResult {
    cacheDir.mkdirs()
    val token = UUID.randomUUID().toString()
    val tempCipherFile = File(cacheDir, "e2ee_dl_${token}.enc")
    val tempPlainFile = File(cacheDir, "e2ee_dl_${token}.dec")
    try {
      val dl = HttpFileTransfer.downloadFileWithSha256(
        url = downloadUrl,
        destFile = tempCipherFile,
        cancelKeyPath = cancelKeyPath,
        headers = headers,
        onProgress = onProgress
      )
      if (!dl.sha256Hex.equals(expectedShaNorm, ignoreCase = true)) {
        throw IOException(
          "[BaiShouCloud] Ciphertext SHA-256 mismatch (expected=$expectedShaNorm, actual=${dl.sha256Hex})"
        )
      }

      val plainLen = FileInputStream(tempCipherFile).use { cipherIn ->
        FileOutputStream(tempPlainFile).use { plainOut ->
          decryptStream(
            cipherInput = cipherIn,
            plainOutput = plainOut,
            dekBytes = dekBytes,
            ivBytes = ivBytes,
            isCancelled = { HttpFileTransfer.isCallActiveOrCanceled(cancelKeyPath) }
          )
        }
      }
      // 认证标签校验与解密均已完成，立即释放百兆密文临时文件再执行原子落盘
      tempCipherFile.delete()

      promotePlainTemp(tempPlainFile)
      return DownloadDecryptResult(plaintextByteLength = plainLen, status = dl.status)
    } finally {
      if (tempCipherFile.exists()) {
        tempCipherFile.delete()
      }
      if (tempPlainFile.exists()) {
        tempPlainFile.delete()
      }
    }
  }

  internal fun httpDownloadAndDecryptToRegularFile(
    cacheDir: File,
    downloadUrl: String,
    destPlainFile: File,
    dekHex: String,
    ivHex: String,
    expectedSha256Hex: String,
    headers: Map<String, String>? = null,
    cancelKeyPath: String = destPlainFile.absolutePath,
    onProgress: ((Long, Long) -> Unit)? = null
  ): DownloadDecryptResult {
    val dekBytes = decodeHexStrict(dekHex, AES_KEY_BYTES, "DEK")
    val ivBytes = decodeHexStrict(ivHex, GCM_IV_BYTES, "IV")
    val expectedShaNorm = normalizeSha256Hex(expectedSha256Hex)
    return downloadVerifyAndDecryptWithPromotion(
      cacheDir = cacheDir,
      downloadUrl = downloadUrl,
      dekBytes = dekBytes,
      ivBytes = ivBytes,
      expectedShaNorm = expectedShaNorm,
      headers = headers,
      cancelKeyPath = cancelKeyPath,
      onProgress = onProgress
    ) { tempPlainFile ->
      promoteRegularFileAtomic(tempPlainFile, destPlainFile)
    }
  }

  private fun openReadableAnyStream(context: Context, uriOrPath: String): InputStream {
    if (uriOrPath.startsWith("content://") || uriOrPath.startsWith("ph://")) {
      return context.contentResolver.openInputStream(Uri.parse(uriOrPath))
        ?: throw FileNotFoundException(uriOrPath)
    }
    return ExternalStorageFiles.openReadableInputStream(context, uriOrPath)
  }

  fun encryptFile(
    context: Context,
    srcPath: String,
    destCipherPath: String,
    dekHex: String
  ): Map<String, Any> {
    val dekBytes = decodeHexStrict(dekHex, AES_KEY_BYTES, "DEK")
    val ivBytes = ByteArray(GCM_IV_BYTES).also { secureRandom.nextBytes(it) }
    val destNorm = ExternalStorageFiles.uriToPath(destCipherPath)
    ExternalStorageFiles.ensureExternalAccessForPaths(context, destNorm)
    val destFile = File(destNorm)
    destFile.parentFile?.mkdirs()

    var succeeded = false
    try {
      openReadableAnyStream(context, srcPath).use { input ->
        FileOutputStream(destFile).use { output ->
          val res = encryptStream(input, output, dekBytes, ivBytes)
          succeeded = true
          return mapOf(
            "ciphertextByteLength" to res.ciphertextByteLength,
            "sha256Hex" to res.sha256Hex,
            "ivHex" to res.ivHex,
            "plaintextMd5Hex" to res.plaintextMd5Hex
          )
        }
      }
    } finally {
      if (!succeeded && destFile.exists()) {
        destFile.delete()
      }
    }
  }

  fun httpDownloadAndDecryptFile(
    context: Context,
    downloadUrl: String,
    destPlainPath: String,
    dekHex: String,
    ivHex: String,
    expectedSha256Hex: String,
    headers: Map<String, String>?,
    onProgress: ((Long, Long) -> Unit)? = null
  ): Map<String, Any> {
    val dekBytes = decodeHexStrict(dekHex, AES_KEY_BYTES, "DEK")
    val ivBytes = decodeHexStrict(ivHex, GCM_IV_BYTES, "IV")
    val expectedShaNorm = normalizeSha256Hex(expectedSha256Hex)

    val destNorm = ExternalStorageFiles.uriToPath(destPlainPath)
    val useSafTree = ExternalStorageFiles.isExternalPath(destNorm) &&
      ExternalStorageFiles.useTreeAccess(context, destPlainPath)
    if (!useSafTree) {
      ExternalStorageFiles.ensureExternalAccessForPaths(context, destNorm)
    }

    val res = downloadVerifyAndDecryptWithPromotion(
      cacheDir = context.cacheDir,
      downloadUrl = downloadUrl,
      dekBytes = dekBytes,
      ivBytes = ivBytes,
      expectedShaNorm = expectedShaNorm,
      headers = headers,
      cancelKeyPath = destPlainPath,
      onProgress = onProgress
    ) { tempPlainFile ->
      if (useSafTree) {
        FileInputStream(tempPlainFile).use { input ->
          StorageTreeAccess.openOutputStream(context, destNorm).use { output ->
            copyStream64k(input, output)
          }
        }
      } else {
        promoteRegularFileAtomic(tempPlainFile, File(destNorm))
      }
    }

    return mapOf(
      "plaintextByteLength" to res.plaintextByteLength,
      "status" to res.status
    )
  }
}
