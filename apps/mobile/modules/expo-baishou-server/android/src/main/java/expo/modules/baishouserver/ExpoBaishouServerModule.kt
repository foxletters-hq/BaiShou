package expo.modules.baishouserver

import android.content.Context
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import fi.iki.elonen.NanoHTTPD
import java.io.File
import java.io.PipedInputStream
import java.io.PipedOutputStream
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.ExecutorService
import java.util.concurrent.PriorityBlockingQueue
import java.util.concurrent.ThreadFactory
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference

internal enum class FsIoPriority(val rank: Int) {
    HIGH(0),
    LOW(1)
}

private class PrioritizedFsTask(
    val priority: FsIoPriority,
    val sequence: Long,
    private val action: Runnable
) : Runnable, Comparable<PrioritizedFsTask> {
    override fun run() {
        action.run()
    }

    override fun compareTo(other: PrioritizedFsTask): Int {
        val priorityCompare = priority.rank.compareTo(other.priority.rank)
        if (priorityCompare != 0) return priorityCompare
        return sequence.compareTo(other.sequence)
    }
}

class ExpoBaishouServerModule : Module() {
    private var mcpServer: BaishouHttpServer? = null
    private var lanServer: BaishouHttpServer? = null
    private val pendingMcpRequests = ConcurrentHashMap<String, PendingMcpRequest>()
    private val activeMcpStreams = ConcurrentHashMap<String, ActiveMcpStream>()
    internal var pendingDirectoryPromise: Promise? = null
    private val fsTaskSequence = AtomicLong(0L)

    /**
     * 单线程双优先级后台 I/O 执行器：
     * 1) 将慢速 FUSE/隐私空间文件操作完全移出 RN JS 线程与 Android 主线程，避免 UI 冻结；
     * 2) 保持单工作线程（core=1, max=1），杜绝同路径读写截断、双写交错与 SAF 追加覆盖；
     * 3) 通过 PriorityBlockingQueue 区分 HIGH（前台读写/常规目录列举与变更）与 LOW（后台递归增量扫盘/MD5），
     *    同优先级按单调序号严格 FIFO，消除后台扫盘与批量 MD5 造成的队头阻塞。
     * 大目录复制、ZIP 打包/解压、HTTP 上传仍使用独立线程，不占用此队列。
     */
    private val fsExecutor: ExecutorService = ThreadPoolExecutor(
        1,
        1,
        0L,
        TimeUnit.MILLISECONDS,
        PriorityBlockingQueue<Runnable>(),
        ThreadFactory { runnable ->
            Thread(runnable, "baishou-fs-io").apply { isDaemon = true }
        }
    )

    internal fun runFsAsync(
        promise: Promise,
        errorCode: String,
        fallbackMessage: String,
        priority: FsIoPriority = FsIoPriority.HIGH,
        block: (Context) -> Any?
    ) {
        val context = appContext.reactContext
        if (context == null) {
            promise.reject("E_NO_CONTEXT", "React context is null", null)
            return
        }
        val seq = fsTaskSequence.getAndIncrement()
        fsExecutor.execute(
            PrioritizedFsTask(priority, seq) {
                try {
                    promise.resolve(block(context))
                } catch (e: java.io.FileNotFoundException) {
                    val rawMsg = e.message ?: fallbackMessage
                    val msg = if (rawMsg.contains("ENOENT", ignoreCase = true)) {
                        rawMsg
                    } else {
                        "ENOENT: $rawMsg"
                    }
                    promise.reject("ENOENT", msg, e)
                } catch (oom: OutOfMemoryError) {
                    android.util.Log.e("ExpoBaishouServer", "runFsAsync OOM: $fallbackMessage", oom)
                    promise.reject(
                        "EFBIG",
                        "OutOfMemoryError: file too large to read into memory ($fallbackMessage)",
                        null
                    )
                } catch (e: Exception) {
                    promise.reject(errorCode, e.message ?: fallbackMessage, e)
                }
            }
        )
    }

    private fun parseMcpResponseHeaders(json: org.json.JSONObject): Map<String, String> {
        val headers = mutableMapOf<String, String>()
        val headersObj = json.optJSONObject("headers")
        if (headersObj != null) {
            val keys = headersObj.keys()
            while (keys.hasNext()) {
                val key = keys.next()
                headers[key] = headersObj.getString(key)
            }
        }
        return headers
    }

    private fun mcpTimeoutErrorResponse(message: String): NanoHTTPD.Response {
        val error = org.json.JSONObject()
            .put("code", -32603)
            .put("message", message)
        val body = org.json.JSONObject()
            .put("jsonrpc", "2.0")
            .put("id", org.json.JSONObject.NULL)
            .put("error", error)
        return buildFixedMcpResponse(
            McpHttpResponse(
                500,
                mapOf("content-type" to "application/json"),
                body.toString()
            )
        )
    }

    private fun dispatchMcpRequestToJs(request: McpHttpRequest): NanoHTTPD.Response {
        val requestId = UUID.randomUUID().toString()
        val latch = CountDownLatch(1)
        val dispatchMeta = AtomicReference<McpDispatchMeta?>(null)
        val pipeOut = PipedOutputStream()
        val pipeIn = PipedInputStream(pipeOut, 64 * 1024)
        pendingMcpRequests[requestId] = PendingMcpRequest(latch, dispatchMeta, pipeOut, pipeIn)

        sendEvent(
            "onMcpHttpRequest",
            mapOf(
                "requestId" to requestId,
                "method" to request.method,
                "path" to request.path,
                "headers" to request.headers,
                "body" to request.body
            )
        )

        val timeoutSec =
            if (request.method == "GET") MCP_STREAM_START_TIMEOUT_SEC else MCP_BUFFERED_TIMEOUT_SEC
        val completed = latch.await(timeoutSec, TimeUnit.SECONDS)
        val pending = pendingMcpRequests.remove(requestId)

        if (!completed || pending == null) {
            pending?.let {
                closeQuietly(it.pipeOut)
                closeQuietly(it.pipeIn)
            }
            return mcpTimeoutErrorResponse("MCP request timed out after ${timeoutSec}s")
        }

        val meta = pending.dispatchMeta.get()
        if (meta == null) {
            closeQuietly(pending.pipeOut)
            closeQuietly(pending.pipeIn)
            return buildFixedMcpResponse(McpHttpResponse(202, emptyMap(), ""))
        }

        return when (meta) {
            is McpDispatchMeta.Fixed -> {
                closeQuietly(pending.pipeOut)
                closeQuietly(pending.pipeIn)
                buildFixedMcpResponse(McpHttpResponse(meta.statusCode, meta.headers, meta.body))
            }
            is McpDispatchMeta.Stream -> {
                buildStreamMcpResponse(meta, pending.pipeIn)
            }
        }
    }

    private fun closePendingMcpRequests(statusCode: Int) {
        pendingMcpRequests.values.forEach { pending ->
            pending.dispatchMeta.set(McpDispatchMeta.Fixed(statusCode, emptyMap(), ""))
            closeQuietly(pending.pipeOut)
            pending.latch.countDown()
        }
        pendingMcpRequests.clear()
        activeMcpStreams.values.forEach { stream ->
            closeQuietly(stream.pipeOut)
            closeQuietly(stream.pipeIn)
        }
        activeMcpStreams.clear()
    }

    private fun stopServerInstance(target: String) {
        when (target) {
            "mcp" -> {
                mcpServer?.stop()
                mcpServer = null
                closePendingMcpRequests(503)
            }
            "lan" -> {
                lanServer?.stop()
                lanServer = null
            }
        }
        sendEvent("onHttpServerPortChanged", mapOf("port" to 0, "server" to target))
    }

    private fun startServerInstance(target: String, port: Int, authToken: String?): Int {
        stopServerInstance(target)
        return try {
            val context = appContext.reactContext ?: throw Exception("React context is null")
            val mcpDispatcher: ((McpHttpRequest) -> NanoHTTPD.Response)? =
                if (target == "mcp") ({ request -> dispatchMcpRequestToJs(request) }) else null
            val instance = BaishouHttpServer(
                port,
                context,
                authToken,
                { evt, payload -> this@ExpoBaishouServerModule.sendEvent(evt, payload) },
                mcpDispatcher
            )
            instance.start(LAN_SOCKET_READ_TIMEOUT_MS, false)
            if (target == "mcp") {
                mcpServer = instance
            } else {
                lanServer = instance
            }
            val boundPort = instance.listeningPort
            sendEvent(
                "onHttpServerPortChanged",
                mapOf("port" to boundPort, "requestedPort" to port, "server" to target)
            )
            boundPort
        } catch (e: Exception) {
            e.printStackTrace()
            sendEvent("onHttpServerPortChanged", mapOf("port" to 0, "server" to target))
            -1
        }
    }

    override fun definition() = ModuleDefinition {
        Name("ExpoBaishouServer")

        Events(
            "onFileReceived",
            "onMcpHttpRequest",
            "onLanUploadStarted",
            "onLanUploadProgress",
            "onLanUploadFailed",
            "onLanSendProgress",
            "onHttpServerPortChanged",
            "onStorageRootCopyProgress",
            "onArchiveImportProgress",
            "onSyncHttpTransferProgress"
        )

        Function("resolveMcpHttpResponse") { requestId: String, responseBody: String ->
            val pending = pendingMcpRequests[requestId] ?: return@Function false
            try {
                if (responseBody.isBlank()) {
                    pending.dispatchMeta.set(McpDispatchMeta.Fixed(202, emptyMap(), ""))
                } else {
                    val json = org.json.JSONObject(responseBody)
                    val statusCode = json.optInt("statusCode", 200)
                    val headers = parseMcpResponseHeaders(json)
                    val body = json.optString("body", responseBody)
                    pending.dispatchMeta.set(McpDispatchMeta.Fixed(statusCode, headers, body))
                }
            } catch (_: Exception) {
                pending.dispatchMeta.set(
                    McpDispatchMeta.Fixed(
                        200,
                        mapOf("content-type" to "application/json"),
                        responseBody
                    )
                )
            }
            closeQuietly(pending.pipeOut)
            closeQuietly(pending.pipeIn)
            pending.latch.countDown()
            true
        }

        Function("beginMcpHttpStream") { requestId: String, responseBody: String ->
            val pending = pendingMcpRequests[requestId] ?: return@Function false
            try {
                val json = org.json.JSONObject(responseBody)
                val statusCode = json.optInt("statusCode", 200)
                val headers = parseMcpResponseHeaders(json)
                pending.dispatchMeta.set(McpDispatchMeta.Stream(statusCode, headers))
                activeMcpStreams[requestId] = ActiveMcpStream(pending.pipeOut, pending.pipeIn)
                pending.latch.countDown()
                true
            } catch (_: Exception) {
                false
            }
        }

        Function("pushMcpHttpStreamChunk") { requestId: String, chunk: String ->
            val stream = activeMcpStreams[requestId] ?: return@Function false
            try {
                stream.pipeOut.write(chunk.toByteArray(Charsets.UTF_8))
                stream.pipeOut.flush()
                true
            } catch (e: Exception) {
                e.printStackTrace()
                false
            }
        }

        Function("endMcpHttpStream") { requestId: String ->
            val stream = activeMcpStreams.remove(requestId) ?: return@Function false
            closeQuietly(stream.pipeOut)
            closeQuietly(stream.pipeIn)
            true
        }

        Function("getServerPort") {
            mcpServer?.listeningPort ?: 0
        }

        Function("getLanServerPort") {
            lanServer?.listeningPort ?: 0
        }

        Function("hasIndependentLanServer") {
            true
        }

        Function("startServer") { port: Int, authToken: String? ->
            startServerInstance("mcp", port, authToken)
        }

        Function("startLanServer") { port: Int ->
            startServerInstance("lan", port, null)
        }

        Function("stopServer") {
            stopServerInstance("mcp")
        }

        Function("stopLanServer") {
            stopServerInstance("lan")
        }

        AsyncFunction("uploadLanFileAsync") { url: String, filePath: String, promise: Promise ->
            try {
                val normalizedPath = filePath.removePrefix("file://")
                val file = File(normalizedPath)
                if (!file.isFile) {
                    promise.reject("E_FILE_NOT_FOUND", "File not found: $normalizedPath", null)
                    return@AsyncFunction
                }

                val status = HttpFileTransfer.uploadFile(
                    url,
                    normalizedPath,
                    "POST",
                    mapOf("Content-Disposition" to "attachment; filename=\"${file.name}\"")
                ) { writtenBytes, totalBytes ->
                    sendEvent(
                        "onLanSendProgress",
                        mapOf("writtenBytes" to writtenBytes, "totalBytes" to totalBytes)
                    )
                }
                promise.resolve(mapOf("status" to status))
            } catch (oom: OutOfMemoryError) {
                android.util.Log.e("ExpoBaishouServer", "uploadLanFileAsync OOM", oom)
                promise.reject(
                    "EFBIG",
                    "OutOfMemoryError: file too large to read into memory (uploadLanFileAsync)",
                    null
                )
            } catch (e: Exception) {
                e.printStackTrace()
                promise.reject("E_LAN_UPLOAD", e.message ?: "Upload failed", e)
            }
        }

        registerStorageAndArchiveDefinitions(this@ExpoBaishouServerModule)
        registerSystemAndMediaDefinitions(this@ExpoBaishouServerModule)
    }
}
