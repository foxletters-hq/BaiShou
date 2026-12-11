package expo.modules.baishouserver

/**
 * 与 JS mobile-file-read-limits 一致：UTF-8 整文件读入上限（64MB），
 * 防止单次整包读入放大为 UTF-16 + JNI + Hermes 对象树导致 OOM；
 * 超过此体积（以及 >8MB）的超大会话 JSON 应走 StreamingSessionJsonReader 流式分批通道。
 */
object MobileExternalReadLimits {
    const val MAX_UTF8_READ_BYTES: Long = 64L * 1024L * 1024L

    fun assertReadableTextBytes(size: Long, pathForError: String) {
        if (size > MAX_UTF8_READ_BYTES) {
            throw java.io.IOException(
                "EFBIG: File too large to read into memory ($size bytes, limit $MAX_UTF8_READ_BYTES): $pathForError"
            )
        }
    }
}
