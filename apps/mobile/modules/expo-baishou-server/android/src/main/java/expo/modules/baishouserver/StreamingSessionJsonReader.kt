package expo.modules.baishouserver

import android.content.Context
import android.util.JsonReader
import android.util.JsonToken
import android.util.JsonWriter
import java.io.BufferedReader
import java.io.BufferedWriter
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.InputStream
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.io.StringWriter
import java.math.BigDecimal
import java.nio.charset.StandardCharsets
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

/**
 * 基于 Android SDK 内置 JsonReader / JsonWriter 的超大会话流式分批读写器：
 * 1) 支持几十 MB ~ 数百 MB 的单文件会话 JSON 以恒定低内存（< 10MB）分批读入 JS 与 SQLite，
 *    避免整包 readText() + UTF-16 + Hermes JSON.parse 触发 OOM 闪退；
 * 2) 支持 64KB 缓冲原地流式重写顶层与 session 块的 vaultName / vaultId / assistantId，
 *    供 autoHeal 在不将整文件读入 JS 堆的前提下安全对齐归属。
 */
internal object StreamingSessionJsonReader {
    private const val IO_BUFFER_BYTES = 64 * 1024
    private const val MAX_JSON_DEPTH = 64
    private const val MAX_ACTIVE_STREAMS = 8
    private const val STREAM_IDLE_TIMEOUT_MS = 5L * 60L * 1000L
    private const val DEFAULT_BATCH_MAX_COUNT = 100
    private const val DEFAULT_BATCH_MAX_CHARS = 3 * 1024 * 1024
    private const val MIN_BATCH_MAX_CHARS = 64 * 1024
    private const val MAX_BATCH_MAX_CHARS = 16 * 1024 * 1024

    private class ActiveSessionStream(
        val handleId: String,
        val inputStream: InputStream,
        val reader: JsonReader,
        var bufferedNextMessageJson: String? = null,
        @Volatile var lastUsedAtMs: Long = System.currentTimeMillis()
    ) {
        fun closeQuietly() {
            bufferedNextMessageJson = null
            try {
                reader.close()
            } catch (_: Throwable) {
                // ignore
            }
            try {
                inputStream.close()
            } catch (_: Throwable) {
                // ignore
            }
        }
    }

    private val activeStreams = ConcurrentHashMap<String, ActiveSessionStream>()

    private fun pruneStaleStreams() {
        val now = System.currentTimeMillis()
        for ((id, stream) in activeStreams.entries) {
            if (now - stream.lastUsedAtMs > STREAM_IDLE_TIMEOUT_MS) {
                activeStreams.remove(id)?.closeQuietly()
            }
        }
        while (activeStreams.size >= MAX_ACTIVE_STREAMS) {
            val oldest = activeStreams.entries.minByOrNull { it.value.lastUsedAtMs } ?: break
            activeStreams.remove(oldest.key)?.closeQuietly()
        }
    }

    private fun newJsonReader(input: InputStream): JsonReader {
        val buffered = BufferedReader(InputStreamReader(input, StandardCharsets.UTF_8), IO_BUFFER_BYTES)
        return JsonReader(buffered).apply { isLenient = true }
    }

    private fun writeNumberRaw(writer: JsonWriter, rawNum: String) {
        val asLong = rawNum.toLongOrNull()
        if (asLong != null) {
            writer.value(asLong)
            return
        }
        val asDecimal = try {
            BigDecimal(rawNum)
        } catch (_: Exception) {
            null
        }
        if (asDecimal != null) {
            writer.value(asDecimal)
        } else {
            writer.value(rawNum.toDoubleOrNull() ?: 0.0)
        }
    }

    private fun copyJsonValue(reader: JsonReader, writer: JsonWriter, depth: Int = 0) {
        if (depth > MAX_JSON_DEPTH) {
            reader.skipValue()
            writer.nullValue()
            return
        }
        when (reader.peek()) {
            JsonToken.BEGIN_OBJECT -> {
                reader.beginObject()
                writer.beginObject()
                while (reader.hasNext()) {
                    writer.name(reader.nextName())
                    copyJsonValue(reader, writer, depth + 1)
                }
                reader.endObject()
                writer.endObject()
            }
            JsonToken.BEGIN_ARRAY -> {
                reader.beginArray()
                writer.beginArray()
                while (reader.hasNext()) {
                    copyJsonValue(reader, writer, depth + 1)
                }
                reader.endArray()
                writer.endArray()
            }
            JsonToken.STRING -> writer.value(reader.nextString())
            JsonToken.NUMBER -> writeNumberRaw(writer, reader.nextString())
            JsonToken.BOOLEAN -> writer.value(reader.nextBoolean())
            JsonToken.NULL -> {
                reader.nextNull()
                writer.nullValue()
            }
            else -> {
                reader.skipValue()
                writer.nullValue()
            }
        }
    }

    private fun readValueAsJsonString(reader: JsonReader, initialCapacity: Int = 1024): String {
        val sw = StringWriter(initialCapacity)
        JsonWriter(sw).use { writer ->
            writer.isLenient = true
            copyJsonValue(reader, writer, 0)
        }
        return sw.toString()
    }

    /**
     * 打开超大会话 JSON 流：
     * - 第一趟流式扫描提取 `session`、顶层标量元数据、`snapshots`、`coldShards` 与 `messageCount`（不将 messages 装进内存）；
     * - 若存在消息，打开第二趟流定位到 `messages` 数组开头并缓存句柄，供后续顺序分批读取。
     */
    fun openSessionStream(context: Context, uri: String): Map<String, Any?> {
        pruneStaleStreams()

        var nestedSessionJson: String? = null
        var snapshotsJson: String? = null
        var coldShardsJson: String? = null
        var messageCount = 0
        var hasMessagesArray = false
        var rootIsArray = false
        var hasTopMetaFields = false

        val topMetaSw = StringWriter(512)
        ExternalStorageFiles.openReadableInputStream(context, uri).use { firstInput ->
            newJsonReader(firstInput).use { reader ->
                val rootToken = reader.peek()
                if (rootToken == JsonToken.BEGIN_ARRAY) {
                    rootIsArray = true
                    hasMessagesArray = true
                    reader.beginArray()
                    while (reader.hasNext()) {
                        reader.skipValue()
                        messageCount += 1
                    }
                    reader.endArray()
                } else if (rootToken != JsonToken.BEGIN_OBJECT) {
                    throw java.io.IOException("Session JSON root must be an object or array: $uri")
                } else {
                    JsonWriter(topMetaSw).use { topWriter ->
                        topWriter.isLenient = true
                        topWriter.beginObject()
                        reader.beginObject()
                        while (reader.hasNext()) {
                            val name = reader.nextName()
                            val token = reader.peek()
                            when (name) {
                                "session" -> {
                                    if (token == JsonToken.BEGIN_OBJECT) {
                                        nestedSessionJson = readValueAsJsonString(reader, 1024)
                                    } else {
                                        reader.skipValue()
                                    }
                                }
                                "messages" -> {
                                    if (token == JsonToken.BEGIN_ARRAY) {
                                        hasMessagesArray = true
                                        reader.beginArray()
                                        while (reader.hasNext()) {
                                            reader.skipValue()
                                            messageCount += 1
                                        }
                                        reader.endArray()
                                    } else {
                                        reader.skipValue()
                                    }
                                }
                                "snapshots" -> {
                                    if (token == JsonToken.BEGIN_ARRAY) {
                                        snapshotsJson = readValueAsJsonString(reader, 2048)
                                    } else {
                                        reader.skipValue()
                                    }
                                }
                                "coldShards" -> {
                                    if (token == JsonToken.BEGIN_ARRAY) {
                                        coldShardsJson = readValueAsJsonString(reader, 1024)
                                    } else {
                                        reader.skipValue()
                                    }
                                }
                                else -> {
                                    when (token) {
                                        JsonToken.STRING,
                                        JsonToken.NUMBER,
                                        JsonToken.BOOLEAN,
                                        JsonToken.NULL -> {
                                            hasTopMetaFields = true
                                            topWriter.name(name)
                                            copyJsonValue(reader, topWriter, 0)
                                        }
                                        else -> reader.skipValue()
                                    }
                                }
                            }
                        }
                        reader.endObject()
                        topWriter.endObject()
                    }
                }
            }
        }

        val topMetaJson = if (hasTopMetaFields) topMetaSw.toString() else null
        var handleId: String? = null

        if (hasMessagesArray && messageCount > 0) {
            val streamInput = ExternalStorageFiles.openReadableInputStream(context, uri)
            val streamReader = newJsonReader(streamInput)
            var positioned = false
            try {
                if (rootIsArray) {
                    streamReader.beginArray()
                    positioned = true
                } else {
                    streamReader.beginObject()
                    while (streamReader.hasNext()) {
                        val name = streamReader.nextName()
                        if (name == "messages" && streamReader.peek() == JsonToken.BEGIN_ARRAY) {
                            streamReader.beginArray()
                            positioned = true
                            break
                        } else {
                            streamReader.skipValue()
                        }
                    }
                }
                if (positioned) {
                    val id = UUID.randomUUID().toString()
                    activeStreams[id] = ActiveSessionStream(id, streamInput, streamReader)
                    handleId = id
                }
            } catch (t: Throwable) {
                try {
                    streamReader.close()
                } catch (_: Throwable) {
                    // ignore
                }
                try {
                    streamInput.close()
                } catch (_: Throwable) {
                    // ignore
                }
                throw t
            }
            if (!positioned) {
                try {
                    streamReader.close()
                } catch (_: Throwable) {
                    // ignore
                }
                try {
                    streamInput.close()
                } catch (_: Throwable) {
                    // ignore
                }
            }
        }

        return mapOf(
            "handleId" to handleId,
            "sessionJson" to (nestedSessionJson ?: topMetaJson),
            "topMetaJson" to topMetaJson,
            "snapshotsJson" to snapshotsJson,
            "coldShardsJson" to coldShardsJson,
            "messageCount" to messageCount
        )
    }

    /**
     * 从已打开的会话流中读取下一批消息 JSON 数组（受条数上限与字符字节上限双重约束）：
     * - 当本批非空且下一条消息将超出 [maxChars] 时，暂存该条消息供下一批消费并立即返回；
     * - 当本批为空时，即使单条消息本身大于 [maxChars]（如含超长 Base64 大图），仍完整读出该单条后立即截断返回。
     */
    fun readSessionStreamBatch(
        handleId: String,
        maxCount: Int = DEFAULT_BATCH_MAX_COUNT,
        maxChars: Int = DEFAULT_BATCH_MAX_CHARS
    ): Map<String, Any?> {
        val stream = activeStreams[handleId]
            ?: return mapOf("messagesJson" to "[]", "count" to 0, "done" to true)
        val safeMaxCount = maxCount.coerceIn(1, 500)
        val safeMaxChars = maxChars.coerceIn(MIN_BATCH_MAX_CHARS, MAX_BATCH_MAX_CHARS)
        stream.lastUsedAtMs = System.currentTimeMillis()

        try {
            val sb = StringBuilder(minOf(safeMaxChars / 4, 256 * 1024).coerceAtLeast(256))
            sb.append('[')
            var count = 0
            var chars = 2

            val pending = stream.bufferedNextMessageJson
            if (pending != null) {
                stream.bufferedNextMessageJson = null
                sb.append(pending)
                count = 1
                chars += pending.length
            }

            while (count < safeMaxCount && chars < safeMaxChars && stream.reader.hasNext()) {
                val msgJson = readValueAsJsonString(stream.reader, 4096)
                if (count > 0 && chars + msgJson.length + 1 > safeMaxChars) {
                    stream.bufferedNextMessageJson = msgJson
                    break
                }
                if (count > 0) {
                    sb.append(',')
                    chars += 1
                }
                sb.append(msgJson)
                count += 1
                chars += msgJson.length
                if (chars >= safeMaxChars) {
                    break
                }
            }

            val done = stream.bufferedNextMessageJson == null && !stream.reader.hasNext()
            if (done) {
                closeSessionStream(handleId)
            }
            sb.append(']')
            return mapOf(
                "messagesJson" to sb.toString(),
                "count" to count,
                "done" to done
            )
        } catch (t: Throwable) {
            closeSessionStream(handleId)
            throw t
        }
    }

    fun closeSessionStream(handleId: String) {
        activeStreams.remove(handleId)?.closeQuietly()
    }

    private fun readOptionalStringValue(reader: JsonReader): String? {
        return when (reader.peek()) {
            JsonToken.STRING -> reader.nextString()
            JsonToken.NULL -> {
                reader.nextNull()
                null
            }
            else -> {
                reader.skipValue()
                null
            }
        }
    }

    private fun normalizeAssistantId(existing: String?): String {
        val trimmed = existing?.trim()
        return if (trimmed.isNullOrEmpty() || trimmed == "default") "latte" else trimmed
    }

    private fun rewriteObjectMetaFields(
        reader: JsonReader,
        writer: JsonWriter,
        targetVaultName: String,
        targetVaultId: String,
        rewriteNestedSession: Boolean
    ) {
        var wroteVaultName = false
        var wroteVaultId = false
        var wroteAssistantId = false

        reader.beginObject()
        writer.beginObject()
        while (reader.hasNext()) {
            val name = reader.nextName()
            when (name) {
                "session" -> {
                    if (rewriteNestedSession && reader.peek() == JsonToken.BEGIN_OBJECT) {
                        writer.name("session")
                        rewriteObjectMetaFields(
                            reader,
                            writer,
                            targetVaultName,
                            targetVaultId,
                            rewriteNestedSession = false
                        )
                    } else {
                        writer.name(name)
                        copyJsonValue(reader, writer, 0)
                    }
                }
                "vaultName" -> {
                    reader.skipValue()
                    writer.name("vaultName").value(targetVaultName)
                    wroteVaultName = true
                }
                "vaultId" -> {
                    reader.skipValue()
                    writer.name("vaultId").value(targetVaultId)
                    wroteVaultId = true
                }
                "assistantId" -> {
                    val existing = readOptionalStringValue(reader)
                    writer.name("assistantId").value(normalizeAssistantId(existing))
                    wroteAssistantId = true
                }
                else -> {
                    writer.name(name)
                    copyJsonValue(reader, writer, 0)
                }
            }
        }
        if (!wroteVaultName) {
            writer.name("vaultName").value(targetVaultName)
        }
        if (!wroteVaultId) {
            writer.name("vaultId").value(targetVaultId)
        }
        if (!wroteAssistantId) {
            writer.name("assistantId").value("latte")
        }
        reader.endObject()
        writer.endObject()
    }

    /**
     * 使用 64KB 缓冲流式重写会话 JSON 的顶层与 `session` 块归属字段（vaultName / vaultId / assistantId），
     * `messages` 数组原样流式透传，绝不将大文件装进堆内存；完成后原子替换目标文件。
     */
    fun rewriteSessionMetaStreaming(
        context: Context,
        uri: String,
        targetVaultName: String,
        targetVaultId: String
    ): Boolean {
        val targetFile = ExternalStorageFiles.resolveWritableRegularFile(context, uri) ?: return false
        val parentDir = targetFile.parentFile ?: return false
        val tempFile = File(parentDir, ".${targetFile.name}.heal-${UUID.randomUUID()}.tmp")

        try {
            FileInputStream(targetFile).use { input ->
                newJsonReader(input).use { reader ->
                    if (reader.peek() != JsonToken.BEGIN_OBJECT) {
                        return false
                    }
                    FileOutputStream(tempFile).use { output ->
                        JsonWriter(
                            BufferedWriter(OutputStreamWriter(output, StandardCharsets.UTF_8), IO_BUFFER_BYTES)
                        ).use { writer ->
                            writer.isLenient = true
                            rewriteObjectMetaFields(
                                reader,
                                writer,
                                targetVaultName,
                                targetVaultId,
                                rewriteNestedSession = true
                            )
                            writer.flush()
                        }
                    }
                }
            }

            if (tempFile.renameTo(targetFile)) {
                return true
            }

            // 部分 Android FUSE 存储不允许 renameTo 直接覆盖目标，先移出原文件备份再安全替换
            val backupFile = File(parentDir, ".${targetFile.name}.bak-${UUID.randomUUID()}.tmp")
            if (!targetFile.renameTo(backupFile)) {
                throw java.io.IOException("Failed to prepare atomic replace for ${targetFile.absolutePath}")
            }
            if (tempFile.renameTo(targetFile)) {
                backupFile.delete()
                return true
            }
            backupFile.renameTo(targetFile)
            throw java.io.IOException("Failed to commit atomic replace for ${targetFile.absolutePath}")
        } catch (t: Throwable) {
            try {
                tempFile.delete()
            } catch (_: Throwable) {
                // ignore
            }
            throw t
        }
    }
}
