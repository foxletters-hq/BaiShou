package expo.modules.baishouserver

import android.app.ApplicationExitInfo
import android.content.Context
import android.os.Build
import android.os.Process
import androidx.annotation.RequiresApi
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.PrintWriter
import java.io.StringWriter
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.atomic.AtomicBoolean

/**
 * 原生层未捕获 JVM 异常与系统退出轨迹采集：
 * 1) 串联安装默认 UncaughtExceptionHandler，崩溃前同步落盘精简堆栈到 cacheDir，
 *    不吞异常、始终交回原有 handler；
 * 2) 配合 Android 11+ ApplicationExitInfo.traceInputStream 在下次冷启动一次性写入诊断日志，
 *    解决 REASON_CRASH 只有 description="crash" 缺少真实堆栈的问题。
 */
internal object NativeCrashTraceRecorder {
    private const val CRASH_TRACE_FILE_NAME = "baishou_last_native_crash.txt"
    private const val MAX_CRASH_TRACE_CHARS = 8192
    private const val MAX_EXIT_TRACE_BYTES = 4096

    private val installed = AtomicBoolean(false)

    fun installOnce(context: Context) {
        val appContext = context.applicationContext ?: context
        if (!installed.compareAndSet(false, true)) return

        val previousHandler = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, throwable ->
            try {
                writeCrashTraceSync(appContext, thread, throwable)
            } catch (_: Throwable) {
                // 诊断落盘失败绝不干扰原始崩溃链路
            } finally {
                previousHandler?.uncaughtException(thread, throwable)
            }
        }
    }

    fun consumeLastCrashTrace(context: Context): String? {
        val appContext = context.applicationContext ?: context
        val file = File(appContext.cacheDir, CRASH_TRACE_FILE_NAME)
        if (!file.isFile) return null

        val content = runCatching {
            FileInputStream(file).use { input ->
                readBoundedUtf8(input, MAX_CRASH_TRACE_CHARS)
            }
        }.getOrNull()

        runCatching { file.delete() }
        val trimmed = content?.trim().orEmpty()
        return trimmed.ifEmpty { null }
    }

    @RequiresApi(Build.VERSION_CODES.R)
    fun readApplicationExitTrace(info: ApplicationExitInfo): String {
        val shouldReadTrace = when (info.reason) {
            ApplicationExitInfo.REASON_CRASH,
            ApplicationExitInfo.REASON_CRASH_NATIVE,
            ApplicationExitInfo.REASON_ANR,
            ApplicationExitInfo.REASON_INITIALIZATION_FAILURE,
            ApplicationExitInfo.REASON_SIGNALED -> true
            else -> false
        }
        if (!shouldReadTrace) return ""

        return runCatching {
            info.traceInputStream?.use { input ->
                readBoundedUtf8(input, MAX_EXIT_TRACE_BYTES).trim()
            }.orEmpty()
        }.getOrDefault("")
    }

    private fun writeCrashTraceSync(context: Context, thread: Thread, throwable: Throwable) {
        val nowMs = System.currentTimeMillis()
        val iso = runCatching {
            SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply {
                timeZone = TimeZone.getTimeZone("UTC")
            }.format(Date(nowMs))
        }.getOrDefault(nowMs.toString())

        val sw = StringWriter(2048)
        PrintWriter(sw).use { pw ->
            pw.println("at=$iso pid=${Process.myPid()} tid=${Process.myTid()} thread=${thread.name}")
            throwable.printStackTrace(pw)
            pw.flush()
        }
        val raw = sw.toString()
        val payload = if (raw.length > MAX_CRASH_TRACE_CHARS) {
            raw.substring(0, MAX_CRASH_TRACE_CHARS) + "\n...[truncated]"
        } else {
            raw
        }

        val file = File(context.cacheDir, CRASH_TRACE_FILE_NAME)
        FileOutputStream(file, false).use { out ->
            out.write(payload.toByteArray(Charsets.UTF_8))
            out.flush()
            runCatching { out.fd.sync() }
        }
    }

    private fun readBoundedUtf8(input: java.io.InputStream, maxBytes: Int): String {
        val buffer = ByteArray(maxBytes + 1)
        var offset = 0
        while (offset < buffer.size) {
            val read = input.read(buffer, offset, buffer.size - offset)
            if (read <= 0) break
            offset += read
        }
        if (offset <= 0) return ""
        val truncated = offset > maxBytes
        val count = if (truncated) maxBytes else offset
        val text = String(buffer, 0, count, Charsets.UTF_8)
        return if (truncated) "$text\n...[truncated]" else text
    }
}
