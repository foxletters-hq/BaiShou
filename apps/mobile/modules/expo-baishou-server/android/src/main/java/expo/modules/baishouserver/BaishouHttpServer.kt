package expo.modules.baishouserver

import android.content.Context
import android.os.Handler
import android.os.Looper
import fi.iki.elonen.NanoHTTPD
import java.io.File
import java.io.FileOutputStream
import java.io.PipedInputStream
import java.io.PipedOutputStream
import java.util.concurrent.CountDownLatch
import java.util.concurrent.atomic.AtomicReference

/** 局域网备份可能较大，默认 5s 读超时会导致传输中断 */
internal const val LAN_SOCKET_READ_TIMEOUT_MS = 10 * 60 * 1000

/** MCP 工具调用可能较慢；GET SSE 等待流式响应头 */
internal const val MCP_BUFFERED_TIMEOUT_SEC = 120L
internal const val MCP_STREAM_START_TIMEOUT_SEC = 60L

internal data class PendingMcpRequest(
    val latch: CountDownLatch,
    val dispatchMeta: AtomicReference<McpDispatchMeta?>,
    val pipeOut: PipedOutputStream,
    val pipeIn: PipedInputStream
)

internal sealed class McpDispatchMeta {
    data class Fixed(val statusCode: Int, val headers: Map<String, String>, val body: String) : McpDispatchMeta()
    data class Stream(val statusCode: Int, val headers: Map<String, String>) : McpDispatchMeta()
}

internal data class ActiveMcpStream(
    val pipeOut: PipedOutputStream,
    val pipeIn: PipedInputStream
)

internal data class McpHttpRequest(
    val method: String,
    /** 含 query 的路径，如 `/mcp`、`/sse`、`/message?sessionId=...` */
    val path: String,
    val headers: Map<String, String>,
    val body: String
)

internal data class McpHttpResponse(
    val statusCode: Int,
    val headers: Map<String, String>,
    val body: String
)

internal fun closeQuietly(closeable: AutoCloseable?) {
    if (closeable == null) return
    try {
        closeable.close()
    } catch (_: Exception) {
    }
}

private fun addMcpCorsHeaders(response: NanoHTTPD.Response) {
    response.addHeader("Access-Control-Allow-Origin", "*")
    response.addHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
    response.addHeader(
        "Access-Control-Allow-Headers",
        "Content-Type, Authorization, Accept, mcp-session-id, Mcp-Session-Id, Last-Event-ID, mcp-protocol-version, MCP-Protocol-Version"
    )
    response.addHeader(
        "Access-Control-Expose-Headers",
        "mcp-session-id, Mcp-Session-Id, mcp-protocol-version, MCP-Protocol-Version"
    )
}

private fun resolveHeaderIgnoreCase(headers: Map<String, String>, targetKey: String): String? {
    for ((key, value) in headers) {
        if (key.equals(targetKey, ignoreCase = true)) {
            return value
        }
    }
    return null
}

internal fun buildFixedMcpResponse(res: McpHttpResponse): NanoHTTPD.Response {
    val status = NanoHTTPD.Response.Status.lookup(res.statusCode) ?: NanoHTTPD.Response.Status.INTERNAL_ERROR
    val explicitContentType = resolveHeaderIgnoreCase(res.headers, "content-type")
    val contentType = when {
        !explicitContentType.isNullOrBlank() -> explicitContentType
        res.body.isBlank() -> "text/plain; charset=utf-8"
        res.body.trimStart().let { it.startsWith("{") || it.startsWith("[") } -> "application/json"
        else -> "text/plain; charset=utf-8"
    }
    val response = NanoHTTPD.newFixedLengthResponse(status, contentType, res.body)
    response.setGzipEncoding(false)
    addMcpCorsHeaders(response)
    val skipKeys = setOf(
        "content-type",
        "content-length",
        "access-control-allow-origin",
        "access-control-allow-methods",
        "access-control-allow-headers",
        "access-control-expose-headers"
    )
    for ((key, value) in res.headers) {
        if (key.lowercase() !in skipKeys) {
            response.addHeader(key, value)
        }
    }
    return response
}

internal fun buildStreamMcpResponse(meta: McpDispatchMeta.Stream, pipeIn: PipedInputStream): NanoHTTPD.Response {
    val status = NanoHTTPD.Response.Status.lookup(meta.statusCode) ?: NanoHTTPD.Response.Status.OK
    val contentType = resolveHeaderIgnoreCase(meta.headers, "content-type") ?: "text/event-stream"
    val response = NanoHTTPD.newChunkedResponse(status, contentType, pipeIn)
    response.setGzipEncoding(false)
    addMcpCorsHeaders(response)
    val skipKeys = setOf(
        "content-type",
        "content-length",
        "transfer-encoding",
        "access-control-allow-origin",
        "access-control-allow-methods",
        "access-control-allow-headers",
        "access-control-expose-headers"
    )
    for ((key, value) in meta.headers) {
        if (key.lowercase() !in skipKeys) {
            response.addHeader(key, value)
        }
    }
    return response
}

internal class BaishouHttpServer(
    port: Int,
    private val context: Context,
    private val authToken: String?,
    private val emitEvent: (String, Map<String, Any>) -> Unit,
    /** MCP server 传入分发器；LAN server 传 null，避免 LAN 端口暴露 MCP 路由 */
    private val dispatchMcpRequest: ((McpHttpRequest) -> NanoHTTPD.Response)? = null
) : NanoHTTPD(port) {

    /**
     * 禁用 NanoHTTPD 默认的 GZIP 包装：
     * NanoHTTPD 对 text/* 与 */json 默认开启 GZIPOutputStream（非 syncFlush），
     * 当客户端携带 Accept-Encoding: gzip 时会导致 SSE 流（text/event-stream）的事件块被压缩缓冲区挂起而无法实时送达。
     */
    override fun useGzipWhenAccepted(r: Response?): Boolean = false

    private fun isAuthorized(session: IHTTPSession): Boolean {
        val token = authToken?.trim().orEmpty()
        if (token.isEmpty()) return true
        val auth = session.headers["authorization"] ?: return false
        return auth == "Bearer $token"
    }

    private fun unauthorizedResponse(): Response {
        return corsResponse(
            Response.Status.UNAUTHORIZED,
            "application/json",
            "{\"jsonrpc\":\"2.0\",\"error\":{\"code\":-32001,\"message\":\"Unauthorized: invalid or missing MCP auth token\"},\"id\":null}"
        )
    }

    private fun corsResponse(status: Response.Status, mimeType: String, body: String): Response {
        val response = newFixedLengthResponse(status, mimeType, body)
        addCorsHeaders(response)
        return response
    }

    private fun addCorsHeaders(response: Response) {
        response.addHeader("Access-Control-Allow-Origin", "*")
        response.addHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
        response.addHeader(
            "Access-Control-Allow-Headers",
            "Content-Type, Authorization, Accept, mcp-session-id, Mcp-Session-Id, Last-Event-ID, mcp-protocol-version, MCP-Protocol-Version"
        )
        response.addHeader(
            "Access-Control-Expose-Headers",
            "mcp-session-id, Mcp-Session-Id, mcp-protocol-version, MCP-Protocol-Version"
        )
    }

    private fun collectHeaders(session: IHTTPSession): Map<String, String> {
        val headers = mutableMapOf<String, String>()
        for ((key, value) in session.headers) {
            headers[key.lowercase()] = value
        }
        return headers
    }

    /**
     * 直接从 inputStream 按 Content-Length 读取，避免 NanoHTTPD parseBody 临时文件在部分机型上 ENOENT。
     */
    private fun readRequestBody(session: IHTTPSession): String {
        val contentLength = session.headers["content-length"]?.toIntOrNull() ?: 0
        if (contentLength <= 0) return ""
        val maxBytes = 10 * 1024 * 1024
        val toRead = contentLength.coerceAtMost(maxBytes)
        val buffer = ByteArray(toRead)
        var totalRead = 0
        while (totalRead < toRead) {
            val read = session.inputStream.read(buffer, totalRead, toRead - totalRead)
            if (read <= 0) break
            totalRead += read
        }
        return if (totalRead > 0) String(buffer, 0, totalRead) else ""
    }

    private fun buildMcpPath(session: IHTTPSession): String {
        val uri = session.uri ?: "/"
        val query = session.queryParameterString
        if (!query.isNullOrEmpty()) return "$uri?$query"
        val parms = session.parms
        if (!parms.isNullOrEmpty()) {
            val rebuilt = parms.entries.joinToString("&") { "${it.key}=${it.value}" }
            if (rebuilt.isNotEmpty()) return "$uri?$rebuilt"
        }
        return uri
    }

    private fun isMcpRoute(uri: String?): Boolean {
        if (uri.isNullOrEmpty()) return false
        return uri == "/mcp" ||
            uri == "/mcp/" ||
            uri.startsWith("/mcp/") ||
            uri == "/sse" ||
            uri == "/sse/" ||
            uri.startsWith("/sse/") ||
            uri == "/message" ||
            uri.startsWith("/message?")
    }

    private fun handleMcp(session: IHTTPSession): Response {
        val dispatch = dispatchMcpRequest
            ?: return newFixedLengthResponse(Response.Status.NOT_FOUND, MIME_PLAINTEXT, "Endpoint Not Found")

        if (session.method == Method.OPTIONS) {
            return corsResponse(Response.Status.OK, MIME_PLAINTEXT, "")
        }

        if (!isAuthorized(session)) {
            return unauthorizedResponse()
        }

        return try {
            val method = session.method.name
            val path = buildMcpPath(session)
            val headers = collectHeaders(session)
            val body = when (session.method) {
                Method.POST -> readRequestBody(session)
                else -> ""
            }
            dispatch(McpHttpRequest(method, path, headers, body))
        } catch (e: Exception) {
            e.printStackTrace()
            corsResponse(
                Response.Status.INTERNAL_ERROR,
                "application/json",
                "{\"jsonrpc\":\"2.0\",\"error\":{\"code\":-32603,\"message\":\"${e.message ?: "Internal Error"}\"},\"id\":null}"
            )
        }
    }

    /**
     * 按 Content-Length 读取请求体。若读到 EOF 才停，在 keep-alive 连接上会一直阻塞，
     * 导致发送方已显示 100% 却永远等不到 HTTP 200。
     */
    private fun streamRequestBodyToFile(
        session: IHTTPSession,
        destFile: File,
        onProgress: ((written: Long, total: Long) -> Unit)? = null
    ): Long {
        val contentLength = session.headers["content-length"]?.toLongOrNull()
        var totalWritten = 0L
        var lastProgressEmit = 0L
        session.inputStream.use { input ->
            FileOutputStream(destFile).use { output ->
                val buffer = ByteArray(64 * 1024)
                var remaining = contentLength
                while (remaining == null || remaining > 0L) {
                    val toRead = when {
                        remaining == null -> buffer.size
                        remaining > buffer.size -> buffer.size
                        else -> remaining.toInt()
                    }
                    val read = input.read(buffer, 0, toRead)
                    if (read <= 0) break
                    output.write(buffer, 0, read)
                    totalWritten += read
                    if (remaining != null) remaining -= read
                    if (onProgress != null && contentLength != null && contentLength > 0L) {
                        val shouldEmit =
                            totalWritten == contentLength ||
                                totalWritten - lastProgressEmit >= 512 * 1024
                        if (shouldEmit) {
                            onProgress(totalWritten, contentLength)
                            lastProgressEmit = totalWritten
                        }
                    }
                }
            }
        }
        if (onProgress != null && contentLength != null && contentLength > 0L) {
            onProgress(totalWritten, contentLength)
        }
        return totalWritten
    }

    override fun serve(session: IHTTPSession): Response {
        val uri = session.uri ?: ""
        if (dispatchMcpRequest != null && isMcpRoute(uri)) {
            return handleMcp(session)
        }

        if (session.method == Method.GET && uri == "/info") {
            return newFixedLengthResponse(Response.Status.OK, "application/json", "{\"status\":\"ok\"}")
        }

        // 上传/接收事件只属于 LAN server；MCP 端口不处理备份包上传
        if (dispatchMcpRequest == null && session.method == Method.POST && session.uri == "/upload") {
            var destFile: File? = null
            try {
                context.cacheDir.listFiles()?.forEach { file ->
                    if (file.name.startsWith("lan_sync_payload_") && file.name.endsWith(".zip")) {
                        runCatching { file.delete() }
                    }
                }
                val targetFile = File(
                    context.cacheDir,
                    "lan_sync_payload_${System.currentTimeMillis()}.zip"
                )
                destFile = targetFile
                val totalBytes = session.headers["content-length"]?.toLongOrNull() ?: 0L
                if (totalBytes > 0L) {
                    emitEvent(
                        "onLanUploadStarted",
                        mapOf("totalBytes" to totalBytes)
                    )
                }
                val bytesWritten = streamRequestBodyToFile(session, targetFile) { written, total ->
                    emitEvent(
                        "onLanUploadProgress",
                        mapOf("writtenBytes" to written, "totalBytes" to total)
                    )
                }

                if (bytesWritten <= 0L) {
                    targetFile.delete()
                    emitEvent("onLanUploadFailed", mapOf("reason" to "No file content"))
                    return newFixedLengthResponse(
                        Response.Status.BAD_REQUEST,
                        "application/json",
                        "{\"error\":\"No file content\"}"
                    )
                }

                if (totalBytes > 0L && bytesWritten < totalBytes) {
                    targetFile.delete()
                    emitEvent("onLanUploadFailed", mapOf("reason" to "Incomplete upload"))
                    return newFixedLengthResponse(
                        Response.Status.BAD_REQUEST,
                        "application/json",
                        "{\"error\":\"Incomplete upload\"}"
                    )
                }

                val savedPath = targetFile.absolutePath
                val response = newFixedLengthResponse(
                    Response.Status.OK,
                    "application/json",
                    "{\"success\":true}"
                )
                // 先返回 HTTP 200，再通知 JS，避免发送方在 RN 桥接期间误判超时/断连
                Handler(Looper.getMainLooper()).post {
                    emitEvent("onFileReceived", mapOf("path" to savedPath))
                }
                return response
            } catch (e: Exception) {
                e.printStackTrace()
                destFile?.delete()
                emitEvent("onLanUploadFailed", mapOf("reason" to (e.message ?: "Internal Error")))
                return newFixedLengthResponse(
                    Response.Status.INTERNAL_ERROR,
                    MIME_PLAINTEXT,
                    e.message ?: "Internal Error"
                )
            }
        }

        return newFixedLengthResponse(Response.Status.NOT_FOUND, MIME_PLAINTEXT, "Endpoint Not Found")
    }
}
