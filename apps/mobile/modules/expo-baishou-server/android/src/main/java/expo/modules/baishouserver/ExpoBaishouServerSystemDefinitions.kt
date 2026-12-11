package expo.modules.baishouserver

import android.app.Activity
import android.app.ActivityManager
import android.app.ApplicationExitInfo
import android.content.Context
import android.content.Intent
import android.os.Build
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.ModuleDefinitionBuilder

private const val OPEN_DIRECTORY_TREE_CODE = 8842

internal fun ModuleDefinitionBuilder.registerSystemAndMediaDefinitions(
    module: ExpoBaishouServerModule
) {
    Function("getLegacyFlutterStorageRoots") {
        val context = module.appContext.reactContext ?: return@Function emptyList<String>()
        LegacyProductionBridge.collectLegacyStorageRoots(context)
    }

    Function("readLegacyFlutterSharedPreferencesXml") {
        val context = module.appContext.reactContext ?: return@Function null
        LegacyProductionBridge.readFlutterSharedPreferencesXml(context)
    }

    Function("getLegacyFlutterAvatarsDirectory") {
        val context = module.appContext.reactContext ?: return@Function null
        LegacyProductionBridge.getLegacyAvatarsDirectory(context)
    }

    Function("mirrorProductionLegacyToExternal") {
        val context = module.appContext.reactContext ?: return@Function mapOf(
            "mirrored" to false,
            "reason" to "no_context"
        )
        LegacyProductionBridge.mirrorProductionLegacyToExternal(context)
    }

    /** 调起系统目录选择器（ACTION_OPEN_DOCUMENT_TREE） */
    AsyncFunction("pickDirectoryAsync") { promise: Promise ->
        if (module.pendingDirectoryPromise != null) {
            promise.reject("E_DIRECTORY_PICKER_IN_PROGRESS", "Directory picker is already open", null)
            return@AsyncFunction
        }
        module.pendingDirectoryPromise = promise
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
            addFlags(Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
            addFlags(Intent.FLAG_GRANT_PREFIX_URI_PERMISSION)
        }
        module.appContext.throwingActivity.startActivityForResult(intent, OPEN_DIRECTORY_TREE_CODE)
    }

    OnActivityDestroys {
        module.pendingDirectoryPromise?.let { promise ->
            module.pendingDirectoryPromise = null
            promise.resolve(mapOf("canceled" to true))
        }
    }

    OnActivityResult { _, (requestCode, resultCode, intent) ->
        if (requestCode != OPEN_DIRECTORY_TREE_CODE || module.pendingDirectoryPromise == null) {
            return@OnActivityResult
        }

        val promise = module.pendingDirectoryPromise!!
        module.pendingDirectoryPromise = null

        if (resultCode != Activity.RESULT_OK || intent?.data == null) {
            promise.resolve(mapOf("canceled" to true))
            return@OnActivityResult
        }

        val context = module.appContext.reactContext
        if (context == null) {
            promise.reject("E_NO_CONTEXT", "React context is null", null)
            return@OnActivityResult
        }

        val treeUri = intent.data!!
        val flags = intent.flags and (
            Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
            )
        try {
            context.contentResolver.takePersistableUriPermission(treeUri, flags)
        } catch (_: Exception) {
            // 部分 ROM 可能不支持持久化，仍可尝试解析路径
        }

        StorageTreeAccess.saveTreeUri(context, treeUri)

        val path = DirectoryTreeUri.resolvePath(context, treeUri)
        if (path.isNullOrBlank()) {
            promise.reject(
                "E_DIRECTORY_PATH",
                "Unable to resolve filesystem path from selected directory",
                null
            )
            return@OnActivityResult
        }

        promise.resolve(
            mapOf(
                "canceled" to false,
                "path" to path,
                "uri" to treeUri.toString()
            )
        )
    }

    OnCreate {
        val context = module.appContext.reactContext
            ?: module.appContext.currentActivity?.applicationContext
        if (context != null) {
            NativeCrashTraceRecorder.installOnce(context)
        }
    }

    OnActivityEntersForeground {
        val context = module.appContext.reactContext
            ?: module.appContext.currentActivity?.applicationContext
        if (context != null) {
            NativeCrashTraceRecorder.installOnce(context)
        }
        AgentKeepAliveService.onAppForegrounded(context)
    }

    OnActivityEntersBackground {
        val context = module.appContext.reactContext
            ?: module.appContext.currentActivity?.applicationContext
        if (context != null) {
            AgentKeepAliveService.onAppBackgrounded(context)
        }
    }

    Function("supportsBackgroundOnlyAgentKeepAlive") {
        true
    }

    Function("startAgentKeepAlive") { sessionId: String?, title: String?, content: String? ->
        val context = module.appContext.reactContext ?: return@Function false
        AgentKeepAliveService.start(context, sessionId, title, content)
    }

    Function("touchAgentKeepAlive") { sessionId: String? ->
        AgentKeepAliveService.touch(sessionId)
    }

    Function("stopAgentKeepAlive") { sessionId: String? ->
        val context = module.appContext.reactContext ?: return@Function false
        AgentKeepAliveService.stop(context, sessionId)
    }

    Function("isAgentKeepAliveActive") {
        AgentKeepAliveService.isActive()
    }

    /**
     * 读取 Android 11+ 系统记录的最近进程退出原因（CRASH / CRASH_NATIVE / LOW_MEMORY / ANR 等），
     * 并在崩溃/ANR 时顺带截取受控长度的 traceInputStream，供冷启动诊断日志定位原生闪退现场。
     * API < 30 或异常时返回空列表。
     */
    Function("getHistoricalProcessExitReasons") { maxCount: Int? ->
        val context = module.appContext.reactContext
            ?: module.appContext.currentActivity?.applicationContext
            ?: return@Function emptyList<Map<String, Any?>>()
        NativeCrashTraceRecorder.installOnce(context)
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            return@Function emptyList<Map<String, Any?>>()
        }
        try {
            val am = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
                ?: return@Function emptyList<Map<String, Any?>>()
            val limit = (maxCount ?: 5).coerceIn(1, 16)
            val reasons = am.getHistoricalProcessExitReasons(context.packageName, 0, limit)
            reasons.map { info ->
                val reasonName = when (info.reason) {
                    ApplicationExitInfo.REASON_UNKNOWN -> "UNKNOWN"
                    ApplicationExitInfo.REASON_EXIT_SELF -> "EXIT_SELF"
                    ApplicationExitInfo.REASON_SIGNALED -> "SIGNALED"
                    ApplicationExitInfo.REASON_LOW_MEMORY -> "LOW_MEMORY"
                    ApplicationExitInfo.REASON_CRASH -> "CRASH"
                    ApplicationExitInfo.REASON_CRASH_NATIVE -> "CRASH_NATIVE"
                    ApplicationExitInfo.REASON_ANR -> "ANR"
                    ApplicationExitInfo.REASON_INITIALIZATION_FAILURE -> "INITIALIZATION_FAILURE"
                    ApplicationExitInfo.REASON_PERMISSION_CHANGE -> "PERMISSION_CHANGE"
                    ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE -> "EXCESSIVE_RESOURCE_USAGE"
                    ApplicationExitInfo.REASON_USER_REQUESTED -> "USER_REQUESTED"
                    ApplicationExitInfo.REASON_USER_STOPPED -> "USER_STOPPED"
                    ApplicationExitInfo.REASON_DEPENDENCY_DIED -> "DEPENDENCY_DIED"
                    ApplicationExitInfo.REASON_OTHER -> "OTHER"
                    14 -> "FREEZER"
                    15 -> "PACKAGE_STATE_CHANGE"
                    16 -> "PACKAGE_UPDATED"
                    else -> "REASON_${info.reason}"
                }
                val desc = info.description?.take(500) ?: ""
                val trace = NativeCrashTraceRecorder.readApplicationExitTrace(info)
                mapOf(
                    "timestamp" to info.timestamp,
                    "pid" to info.pid,
                    "reason" to info.reason,
                    "reasonName" to reasonName,
                    "status" to info.status,
                    "importance" to info.importance,
                    "pssKb" to info.pss,
                    "rssKb" to info.rss,
                    "description" to desc,
                    "trace" to trace
                )
            }
        } catch (_: Throwable) {
            emptyList<Map<String, Any?>>()
        }
    }

    /** 读取并清除上次原生未捕获 JVM 异常同步落盘的堆栈文本（若有） */
    Function("consumeLastNativeCrashTrace") {
        val context = module.appContext.reactContext
            ?: module.appContext.currentActivity?.applicationContext
            ?: return@Function null
        NativeCrashTraceRecorder.installOnce(context)
        NativeCrashTraceRecorder.consumeLastCrashTrace(context)
    }

    Function("getBackgroundKeepAliveStatus") {
        val context = module.appContext.reactContext
            ?: module.appContext.currentActivity?.applicationContext
            ?: return@Function mapOf(
                "ignoringBatteryOptimizations" to false,
                "notificationsEnabled" to false,
                "keepAliveActive" to false,
                "oemKey" to BackgroundKeepAliveHelper.getOemKey(),
                "sdkInt" to Build.VERSION.SDK_INT
            )
        BackgroundKeepAliveHelper.getStatus(context)
    }

    Function("requestIgnoreBatteryOptimizations") {
        val activity = module.appContext.currentActivity
        val context = activity ?: module.appContext.reactContext ?: return@Function false
        BackgroundKeepAliveHelper.requestIgnoreBatteryOptimizations(context, activity)
    }

    Function("openOemBackgroundSettings") {
        val activity = module.appContext.currentActivity
        val context = activity ?: module.appContext.reactContext ?: return@Function false
        BackgroundKeepAliveHelper.openOemBackgroundSettings(context, activity)
    }

    Function("openAppNotificationSettings") {
        val activity = module.appContext.currentActivity
        val context = activity ?: module.appContext.reactContext ?: return@Function false
        BackgroundKeepAliveHelper.openAppNotificationSettings(context, activity)
    }

    AsyncFunction("saveImageToGalleryAsync") { uriOrData: String, promise: Promise ->
        val context = module.appContext.reactContext
            ?: module.appContext.currentActivity?.applicationContext
        if (context == null) {
            promise.reject("E_NO_CONTEXT", "React context is null", null)
            return@AsyncFunction
        }
        Thread {
            try {
                val savedUri = MediaStoreGallerySaver.saveImageToGallery(context, uriOrData)
                promise.resolve(savedUri)
            } catch (e: Throwable) {
                android.util.Log.e("ExpoBaishouServer", "saveImageToGalleryAsync failed", e)
                promise.reject(
                    "E_SAVE_TO_GALLERY",
                    e.message ?: e.javaClass.simpleName,
                    e as? Exception
                )
            }
        }.start()
    }

    Function("launchAppPackage") { packageName: String ->
        val context = module.appContext.reactContext ?: return@Function false
        val trimmed = packageName.trim()
        if (trimmed.isEmpty()) return@Function false
        val launchIntent = context.packageManager?.getLaunchIntentForPackage(trimmed)
            ?: return@Function false
        launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(launchIntent)
        true
    }

    AsyncFunction("pbkdf2Sha256Async") {
        password: String,
        saltBase64: String,
        iterations: Int,
        keyByteLength: Int,
        promise: Promise ->
        Thread {
            try {
                val derivedBase64 = NativeCryptoHelper.derivePbkdf2Sha256Base64(
                    password,
                    saltBase64,
                    iterations,
                    keyByteLength
                )
                promise.resolve(derivedBase64)
            } catch (e: Throwable) {
                android.util.Log.e("ExpoBaishouServer", "pbkdf2Sha256Async failed", e)
                promise.reject(
                    "E_PBKDF2_SHA256",
                    e.message ?: e.javaClass.simpleName,
                    e as? Exception
                )
            }
        }.start()
    }
}
