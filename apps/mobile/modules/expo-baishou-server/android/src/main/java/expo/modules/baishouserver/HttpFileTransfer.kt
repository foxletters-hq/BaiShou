package expo.modules.baishouserver

import okhttp3.Call
import okhttp3.Dns
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.asRequestBody
import okio.Buffer
import okio.BufferedSink
import okio.ForwardingSink
import okio.buffer
import java.io.File
import java.io.FileNotFoundException
import java.io.FileOutputStream
import java.io.IOException
import java.net.Inet4Address
import java.net.InetAddress
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

internal class HttpStatusException(
  val statusCode: Int,
  message: String
) : IOException(message)

internal data class DownloadSha256Result(
  val status: Int,
  val byteLength: Long,
  val sha256Hex: String
)

/** 从磁盘路径流式 HTTP 上传与下载，避免整文件进 JS 堆或沙盒中转 */
object HttpFileTransfer {
  private const val DOWNLOAD_BUFFER_BYTES = 64 * 1024
  private val client = OkHttpClient.Builder()
    // 局域网发送前已经探路；连接仍失败时不要卡 60 秒；双栈网络下 IPv4 优先避免 IPv6 黑洞卡死
    .connectTimeout(10, TimeUnit.SECONDS)
    .dns(
      object : Dns {
        override fun lookup(hostname: String): List<InetAddress> {
          return Dns.SYSTEM.lookup(hostname)
            .sortedBy { if (it is Inet4Address) 0 else 1 }
        }
      }
    )
    .readTimeout(15, TimeUnit.MINUTES)
    .writeTimeout(15, TimeUnit.MINUTES)
    .build()

  private val activeCalls = ConcurrentHashMap<String, Call>()
  private val pathLocks = ConcurrentHashMap<String, Any>()

  private fun uploadKey(filePath: String): String =
    ExternalStorageFiles.uriToPath(filePath.removePrefix("file://"))
      .replace('\\', '/')
      .trimEnd('/')

  fun cancelUpload(filePath: String?) {
    if (filePath.isNullOrBlank()) {
      cancelAllUploads()
      return
    }
    activeCalls.remove(uploadKey(filePath))?.cancel()
  }

  fun cancelAllUploads() {
    activeCalls.values.forEach { it.cancel() }
    activeCalls.clear()
  }

  /** @deprecated 使用 cancelUpload(null) 取消全部 */
  fun cancelActiveUpload() {
    cancelAllUploads()
  }

  fun uploadFile(
    url: String,
    filePath: String,
    method: String,
    headers: Map<String, String>,
    onProgress: ((writtenBytes: Long, totalBytes: Long) -> Unit)? = null
  ): Int {
    val normalized = uploadKey(filePath)
    val file = File(normalized)
    if (!file.isFile) {
      throw FileNotFoundException(filePath)
    }
    val pathLock = pathLocks.computeIfAbsent(normalized) { Any() }
    synchronized(pathLock) {
      val rawBody = file.asRequestBody("application/octet-stream".toMediaTypeOrNull())
      val throttledProgress =
        if (onProgress != null) {
          ThrottledProgressReporter(250L, onProgress)
        } else {
          null
        }
      val body =
        if (throttledProgress != null) {
          ProgressRequestBody(rawBody) { written, total ->
            throttledProgress.report(written, total)
          }
        } else {
          rawBody
        }
      val builder = Request.Builder().url(url).method(method.uppercase(), body)
      headers.forEach { (key, value) -> builder.header(key, value) }
      val call = client.newCall(builder.build())
      activeCalls[normalized] = call
      try {
        call.execute().use { response ->
          if (!response.isSuccessful && call.isCanceled()) {
            throw IOException("HTTP upload canceled")
          }
          return response.code
        }
      } finally {
        activeCalls.remove(normalized, call)
        if (!activeCalls.containsKey(normalized)) {
          pathLocks.remove(normalized)
        }
      }
    }
  }

  internal fun isCallActiveOrCanceled(filePath: String): Boolean {
    val call = activeCalls[uploadKey(filePath)] ?: return false
    return call.isCanceled()
  }

  internal fun downloadFileWithSha256(
    url: String,
    destFile: File,
    cancelKeyPath: String,
    headers: Map<String, String>? = null,
    onProgress: ((writtenBytes: Long, totalBytes: Long) -> Unit)? = null
  ): DownloadSha256Result {
    val key = uploadKey(cancelKeyPath)
    destFile.parentFile?.mkdirs()
    val builder = Request.Builder().url(url).get()
    headers?.forEach { (k, v) -> builder.header(k, v) }
    val call = client.newCall(builder.build())
    activeCalls[key] = call
    var succeeded = false
    try {
      call.execute().use { response ->
        if (!response.isSuccessful) {
          if (call.isCanceled()) {
            throw IOException("HTTP download canceled")
          }
          throw HttpStatusException(
            response.code,
            "[BaiShouCloud] COS GET failed (${response.code})"
          )
        }
        val body = response.body ?: throw IOException("Empty HTTP response body")
        val contentLength = body.contentLength().coerceAtLeast(0L)
        val throttledProgress =
          if (onProgress != null) {
            ThrottledProgressReporter(250L, onProgress)
          } else {
            null
          }
        val sha256 = MessageDigest.getInstance("SHA-256")
        val buffer = ByteArray(DOWNLOAD_BUFFER_BYTES)
        var totalWritten = 0L

        body.byteStream().use { input ->
          FileOutputStream(destFile).use { output ->
            var readLen: Int
            while (input.read(buffer).also { readLen = it } != -1) {
              if (call.isCanceled() || Thread.currentThread().isInterrupted) {
                throw IOException("HTTP download canceled")
              }
              if (readLen == 0) continue
              output.write(buffer, 0, readLen)
              sha256.update(buffer, 0, readLen)
              totalWritten += readLen.toLong()
              throttledProgress?.report(totalWritten, contentLength)
            }
            output.flush()
          }
        }
        if (call.isCanceled() || Thread.currentThread().isInterrupted) {
          throw IOException("HTTP download canceled")
        }
        if (contentLength > 0L) {
          throttledProgress?.report(totalWritten, totalWritten)
        }
        val sha256Hex = StreamingE2eeFileCrypto.bytesToLowerHex(sha256.digest())
        succeeded = true
        return DownloadSha256Result(
          status = response.code,
          byteLength = totalWritten,
          sha256Hex = sha256Hex
        )
      }
    } finally {
      activeCalls.remove(key, call)
      if (!succeeded && destFile.exists()) {
        destFile.delete()
      }
    }
  }

  private class ThrottledProgressReporter(
    private val minIntervalMs: Long,
    private val listener: (writtenBytes: Long, totalBytes: Long) -> Unit
  ) {
    @Volatile
    private var lastAt = 0L

    @Volatile
    private var lastWritten = -1L

    @Synchronized
    fun report(written: Long, total: Long) {
      val now = System.currentTimeMillis()
      val done = total > 0 && written >= total
      if (!done && written <= lastWritten) return
      if (!done && now - lastAt < minIntervalMs) return
      lastAt = now
      lastWritten = written
      listener(written, total)
    }
  }

  private class ProgressRequestBody(
    private val delegate: RequestBody,
    private val listener: (writtenBytes: Long, totalBytes: Long) -> Unit
  ) : RequestBody() {
    override fun contentType() = delegate.contentType()

    override fun contentLength() = delegate.contentLength()

    override fun writeTo(sink: BufferedSink) {
      val total = contentLength()
      val progressSink = object : ForwardingSink(sink) {
        var bytesWritten = 0L

        override fun write(source: Buffer, byteCount: Long) {
          super.write(source, byteCount)
          bytesWritten += byteCount
          listener(bytesWritten, total)
        }
      }.buffer()
      delegate.writeTo(progressSink)
      progressSink.flush()
    }
  }
}
