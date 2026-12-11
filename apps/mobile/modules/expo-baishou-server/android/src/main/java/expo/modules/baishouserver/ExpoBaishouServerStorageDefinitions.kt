package expo.modules.baishouserver

import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.ModuleDefinitionBuilder

private inline fun <T> guardSyncOom(op: String, block: () -> T): T {
    return try {
        block()
    } catch (oom: OutOfMemoryError) {
        android.util.Log.e("ExpoBaishouServer", "$op OOM", oom)
        throw java.io.IOException(
            "EFBIG: OutOfMemoryError: file too large to read into memory ($op)"
        )
    }
}

private fun rejectOom(promise: Promise, op: String, oom: OutOfMemoryError) {
    android.util.Log.e("ExpoBaishouServer", "$op OOM", oom)
    promise.reject(
        "EFBIG",
        "OutOfMemoryError: file too large to read into memory ($op)",
        null
    )
}

internal fun ModuleDefinitionBuilder.registerStorageAndArchiveDefinitions(
    module: ExpoBaishouServerModule
) {
    /** Android 11+ 全文件访问；较低版本检查 WRITE_EXTERNAL_STORAGE；SAF 目录树亦视为已授权 */
    Function("hasAllFilesAccess") {
        val context = module.appContext.reactContext ?: return@Function false
        ExternalStorageFiles.hasExternalAccess(context)
    }

    /** 打开系统「允许管理所有文件」或应用权限页（按厂商尝试多个 Intent） */
    Function("openAllFilesAccessSettings") {
        val context = module.appContext.throwingActivity
        AllFilesAccessSettingsOpener.open(context, context.packageName)
    }

    /** 设备厂商 key，供 JS 展示 ROM 专属引导文案（xiaomi / huawei / oppo / vivo / samsung / generic） */
    Function("getStoragePermissionOemKey") {
        AllFilesAccessSettingsOpener.getManufacturerKey()
    }

    /** 使用 java.io.File 探测外部 BaiShou_Root 可写（绕过 expo-file-system 的 Scoped Storage 限制） */
    Function("probeExternalStorageWritable") {
        val context = module.appContext.reactContext ?: return@Function false
        ExternalStorageFiles.probeWritable(context)
    }

    /** 细分存储权限状态，供 JS 展示 realme「存储空间」与「管理所有文件」差异引导 */
    Function("getStoragePermissionState") {
        val context = module.appContext.reactContext ?: return@Function emptyMap<String, Any>()
        StoragePermissionHelper.getState(context)
    }

    Function("externalGetInfo") { path: String ->
        val context = module.appContext.reactContext ?: throw Exception("React context is null")
        ExternalStorageFiles.getInfo(context, path)
    }

    Function("externalMakeDirectory") { path: String, intermediates: Boolean ->
        val context = module.appContext.reactContext ?: throw Exception("React context is null")
        ExternalStorageFiles.makeDirectory(context, path, intermediates)
    }

    Function("externalWriteString") { path: String, content: String ->
        val context = module.appContext.reactContext ?: throw Exception("React context is null")
        guardSyncOom("externalWriteString") { ExternalStorageFiles.writeString(context, path, content) }
    }

    Function("externalAppendString") { path: String, content: String ->
        val context = module.appContext.reactContext ?: throw Exception("React context is null")
        guardSyncOom("externalAppendString") { ExternalStorageFiles.appendString(context, path, content) }
    }

    Function("externalWriteBase64") { path: String, base64: String ->
        val context = module.appContext.reactContext ?: throw Exception("React context is null")
        guardSyncOom("externalWriteBase64") { ExternalStorageFiles.writeBase64(context, path, base64) }
    }

    Function("externalReadString") { path: String ->
        val context = module.appContext.reactContext ?: throw Exception("React context is null")
        guardSyncOom("externalReadString") { ExternalStorageFiles.readString(context, path) }
    }

    Function("externalReadHeadString") { path: String, maxBytes: Int ->
        val context = module.appContext.reactContext ?: throw Exception("React context is null")
        guardSyncOom("externalReadHeadString") { ExternalStorageFiles.readHeadUtf8(context, path, maxBytes) }
    }

    Function("localReadHeadString") { path: String, maxBytes: Int ->
        val context = module.appContext.reactContext ?: throw Exception("React context is null")
        guardSyncOom("localReadHeadString") { ExternalStorageFiles.readHeadUtf8Any(context, path, maxBytes) }
    }

    Function("externalReadBase64") { path: String ->
        val context = module.appContext.reactContext ?: throw Exception("React context is null")
        guardSyncOom("externalReadBase64") { ExternalStorageFiles.readBase64(context, path) }
    }

    Function("externalDelete") { path: String, idempotent: Boolean ->
        val context = module.appContext.reactContext ?: throw Exception("React context is null")
        ExternalStorageFiles.deletePath(context, path, idempotent)
    }

    Function("externalReadDirectory") { path: String ->
        val context = module.appContext.reactContext ?: throw Exception("React context is null")
        ExternalStorageFiles.readDirectory(context, path)
    }

    AsyncFunction("externalGetInfoAsync") { path: String, promise: Promise ->
        module.runFsAsync(promise, "E_EXTERNAL_INFO", "externalGetInfo failed") { ctx ->
            ExternalStorageFiles.getInfo(ctx, path)
        }
    }

    AsyncFunction("externalMakeDirectoryAsync") { path: String, intermediates: Boolean, promise: Promise ->
        module.runFsAsync(promise, "E_EXTERNAL_MKDIR", "externalMakeDirectory failed") { ctx ->
            ExternalStorageFiles.makeDirectory(ctx, path, intermediates)
            null
        }
    }

    AsyncFunction("externalWriteStringAsync") { path: String, content: String, promise: Promise ->
        module.runFsAsync(promise, "E_EXTERNAL_WRITE", "externalWriteString failed") { ctx ->
            ExternalStorageFiles.writeString(ctx, path, content)
            null
        }
    }

    AsyncFunction("externalAppendStringAsync") { path: String, content: String, promise: Promise ->
        module.runFsAsync(promise, "E_EXTERNAL_APPEND", "externalAppendString failed") { ctx ->
            ExternalStorageFiles.appendString(ctx, path, content)
            null
        }
    }

    AsyncFunction("externalWriteBase64Async") { path: String, base64: String, promise: Promise ->
        module.runFsAsync(promise, "E_EXTERNAL_WRITE_B64", "externalWriteBase64 failed") { ctx ->
            ExternalStorageFiles.writeBase64(ctx, path, base64)
            null
        }
    }

    AsyncFunction("externalReadStringAsync") { path: String, promise: Promise ->
        module.runFsAsync(promise, "E_EXTERNAL_READ", "externalReadString failed") { ctx ->
            ExternalStorageFiles.readString(ctx, path)
        }
    }

    AsyncFunction("externalReadHeadStringAsync") { path: String, maxBytes: Int, promise: Promise ->
        module.runFsAsync(promise, "E_EXTERNAL_READ_HEAD", "externalReadHeadString failed") { ctx ->
            ExternalStorageFiles.readHeadUtf8(ctx, path, maxBytes)
        }
    }

    AsyncFunction("localReadHeadStringAsync") { path: String, maxBytes: Int, promise: Promise ->
        module.runFsAsync(promise, "E_LOCAL_READ_HEAD", "localReadHeadString failed") { ctx ->
            ExternalStorageFiles.readHeadUtf8Any(ctx, path, maxBytes)
        }
    }

    AsyncFunction("openSessionJsonStreamAsync") { path: String, promise: Promise ->
        module.runFsAsync(promise, "E_SESSION_STREAM_OPEN", "openSessionJsonStream failed") { ctx ->
            StreamingSessionJsonReader.openSessionStream(ctx, path)
        }
    }

    AsyncFunction("readSessionJsonStreamBatchAsync") {
        handleId: String,
        maxCount: Int,
        maxChars: Int,
        promise: Promise
    ->
        module.runFsAsync(promise, "E_SESSION_STREAM_READ", "readSessionJsonStreamBatch failed") { _ ->
            StreamingSessionJsonReader.readSessionStreamBatch(handleId, maxCount, maxChars)
        }
    }

    AsyncFunction("closeSessionJsonStreamAsync") { handleId: String, promise: Promise ->
        module.runFsAsync(promise, "E_SESSION_STREAM_CLOSE", "closeSessionJsonStream failed") { _ ->
            StreamingSessionJsonReader.closeSessionStream(handleId)
            null
        }
    }

    AsyncFunction("rewriteSessionJsonMetaAsync") {
        path: String,
        targetVaultName: String,
        targetVaultId: String,
        promise: Promise
    ->
        module.runFsAsync(promise, "E_SESSION_META_REWRITE", "rewriteSessionJsonMeta failed") { ctx ->
            StreamingSessionJsonReader.rewriteSessionMetaStreaming(
                ctx,
                path,
                targetVaultName,
                targetVaultId
            )
        }
    }

    AsyncFunction("externalReadBase64Async") { path: String, promise: Promise ->
        module.runFsAsync(promise, "E_EXTERNAL_READ_B64", "externalReadBase64 failed") { ctx ->
            ExternalStorageFiles.readBase64(ctx, path)
        }
    }

    AsyncFunction("externalDeleteAsync") { path: String, idempotent: Boolean, promise: Promise ->
        module.runFsAsync(promise, "E_EXTERNAL_DELETE", "externalDelete failed") { ctx ->
            ExternalStorageFiles.deletePath(ctx, path, idempotent)
            null
        }
    }

    AsyncFunction("externalReadDirectoryAsync") { path: String, promise: Promise ->
        module.runFsAsync(promise, "E_EXTERNAL_READDIR", "externalReadDirectory failed") { ctx ->
            ExternalStorageFiles.readDirectory(ctx, path)
        }
    }

    AsyncFunction("localGetInfoAsync") { path: String, promise: Promise ->
        module.runFsAsync(promise, "E_LOCAL_INFO", "localGetInfo failed") { ctx ->
            ExternalStorageFiles.getInfoAny(ctx, path)
        }
    }

    AsyncFunction("localReadDirectoryAsync") { path: String, promise: Promise ->
        module.runFsAsync(promise, "E_LOCAL_READDIR", "localReadDirectory failed") { ctx ->
            ExternalStorageFiles.readDirectoryAny(ctx, path)
        }
    }

    AsyncFunction("localAppendStringAsync") { path: String, content: String, promise: Promise ->
        module.runFsAsync(promise, "E_LOCAL_APPEND", "localAppendString failed") { ctx ->
            ExternalStorageFiles.appendStringAny(ctx, path, content)
            null
        }
    }

    AsyncFunction("externalScanIncrementalSyncFiles") { path: String, promise: Promise ->
        module.runFsAsync(
            promise,
            "E_EXTERNAL_SCAN_SYNC",
            "externalScanIncrementalSyncFiles failed",
            FsIoPriority.LOW
        ) { ctx ->
            ExternalStorageFiles.scanIncrementalSyncFiles(ctx, path)
        }
    }

    AsyncFunction("externalScanIncrementalSyncFilesScoped") {
        path: String,
        allowedVaultDirs: List<String>,
        promise: Promise ->
        module.runFsAsync(
            promise,
            "E_EXTERNAL_SCAN_SYNC",
            "externalScanIncrementalSyncFilesScoped failed",
            FsIoPriority.LOW
        ) { ctx ->
            ExternalStorageFiles.scanIncrementalSyncFiles(ctx, path, allowedVaultDirs)
        }
    }

    /** 应用沙盒等任意本地路径（无需外部存储权限） */
    Function("localGetInfo") { path: String ->
        val context = module.appContext.reactContext ?: throw Exception("React context is null")
        ExternalStorageFiles.getInfoAny(context, path)
    }

    Function("localReadDirectory") { path: String ->
        val context = module.appContext.reactContext ?: throw Exception("React context is null")
        ExternalStorageFiles.readDirectoryAny(context, path)
    }

    AsyncFunction("localScanIncrementalSyncFiles") { path: String, promise: Promise ->
        module.runFsAsync(
            promise,
            "E_LOCAL_SCAN_SYNC",
            "localScanIncrementalSyncFiles failed",
            FsIoPriority.LOW
        ) { ctx ->
            ExternalStorageFiles.scanIncrementalSyncFilesLocal(ctx, path)
        }
    }

    AsyncFunction("localScanIncrementalSyncFilesScoped") {
        path: String,
        allowedVaultDirs: List<String>,
        promise: Promise ->
        module.runFsAsync(
            promise,
            "E_LOCAL_SCAN_SYNC",
            "localScanIncrementalSyncFilesScoped failed",
            FsIoPriority.LOW
        ) { ctx ->
            ExternalStorageFiles.scanIncrementalSyncFilesLocal(ctx, path, allowedVaultDirs)
        }
    }

    AsyncFunction("localMd5Hex") { path: String, promise: Promise ->
        module.runFsAsync(
            promise,
            "E_LOCAL_MD5",
            "localMd5Hex failed",
            FsIoPriority.LOW
        ) { ctx ->
            ExternalStorageFiles.md5HexAny(ctx, path)
        }
    }

    AsyncFunction("externalMd5Hex") { path: String, promise: Promise ->
        module.runFsAsync(
            promise,
            "E_EXTERNAL_MD5",
            "externalMd5Hex failed",
            FsIoPriority.LOW
        ) { ctx ->
            ExternalStorageFiles.md5HexExternal(ctx, path)
        }
    }

    Function("readFileChunkBase64") { path: String, position: Double, length: Int ->
        val context = module.appContext.reactContext ?: throw Exception("React context is null")
        guardSyncOom("readFileChunkBase64") {
            ExternalStorageFiles.readBase64RangeAny(context, path, position.toLong(), length)
        }
    }

    Function("cancelHttpUploadFile") { filePath: String? ->
        HttpFileTransfer.cancelUpload(filePath)
    }

    AsyncFunction("httpUploadFileAsync") {
        url: String,
        filePath: String,
        method: String,
        headers: Map<String, String>,
        promise: Promise
    ->
        Thread {
            try {
                val status = HttpFileTransfer.uploadFile(url, filePath, method, headers) { written, total ->
                    module.sendEvent(
                        "onSyncHttpTransferProgress",
                        mapOf(
                            "filePath" to filePath,
                            "writtenBytes" to written,
                            "totalBytes" to total
                        )
                    )
                }
                promise.resolve(mapOf("status" to status))
            } catch (oom: OutOfMemoryError) {
                rejectOom(promise, "httpUploadFileAsync", oom)
            } catch (e: Exception) {
                promise.reject("E_HTTP_UPLOAD", e.message ?: "HTTP upload failed", e)
            }
        }.start()
    }

    AsyncFunction("e2eeEncryptFileAsync") {
        srcPath: String,
        destCipherPath: String,
        dekHex: String,
        promise: Promise
    ->
        val context = module.appContext.reactContext
        if (context == null) {
            promise.reject("E_NO_CONTEXT", "React context is null", null)
            return@AsyncFunction
        }
        Thread {
            try {
                val result = StreamingE2eeFileCrypto.encryptFile(
                    context,
                    srcPath,
                    destCipherPath,
                    dekHex
                )
                promise.resolve(result)
            } catch (e: java.io.FileNotFoundException) {
                val rawMsg = e.message ?: srcPath
                val msg = if (rawMsg.contains("ENOENT", ignoreCase = true)) {
                    rawMsg
                } else {
                    "ENOENT: $rawMsg"
                }
                promise.reject("ENOENT", msg, e)
            } catch (oom: OutOfMemoryError) {
                rejectOom(promise, "e2eeEncryptFileAsync", oom)
            } catch (e: Exception) {
                promise.reject("E_E2EE_ENCRYPT", e.message ?: "E2EE file encrypt failed", e)
            }
        }.start()
    }

    AsyncFunction("e2eeHttpDownloadAndDecryptFileAsync") {
        downloadUrl: String,
        destPlainPath: String,
        dekHex: String,
        ivHex: String,
        expectedSha256Hex: String,
        headers: Map<String, String>?,
        promise: Promise
    ->
        val context = module.appContext.reactContext
        if (context == null) {
            promise.reject("E_NO_CONTEXT", "React context is null", null)
            return@AsyncFunction
        }
        Thread {
            try {
                val result = StreamingE2eeFileCrypto.httpDownloadAndDecryptFile(
                    context = context,
                    downloadUrl = downloadUrl,
                    destPlainPath = destPlainPath,
                    dekHex = dekHex,
                    ivHex = ivHex,
                    expectedSha256Hex = expectedSha256Hex,
                    headers = headers
                ) { written, total ->
                    module.sendEvent(
                        "onSyncHttpTransferProgress",
                        mapOf(
                            "filePath" to destPlainPath,
                            "writtenBytes" to written,
                            "totalBytes" to total
                        )
                    )
                }
                promise.resolve(result)
            } catch (e: javax.crypto.AEADBadTagException) {
                promise.reject(
                    "E_E2EE_AUTH_TAG",
                    e.message ?: "AES-256-GCM authentication tag mismatch: unable to authenticate data",
                    e
                )
            } catch (oom: OutOfMemoryError) {
                rejectOom(promise, "e2eeHttpDownloadAndDecryptFileAsync", oom)
            } catch (e: Exception) {
                promise.reject(
                    "E_E2EE_DOWNLOAD_DECRYPT",
                    e.message ?: "E2EE HTTP download and decrypt failed",
                    e
                )
            }
        }.start()
    }

    Function("localAppendString") { path: String, content: String ->
        val context = module.appContext.reactContext ?: throw Exception("React context is null")
        guardSyncOom("localAppendString") { ExternalStorageFiles.appendStringAny(context, path, content) }
    }

    AsyncFunction("nativeUnzipArchive") { zipPath: String, destDir: String, promise: Promise ->
        val context = module.appContext.reactContext
        if (context == null) {
            promise.reject("E_NO_CONTEXT", "React context is null", null)
            return@AsyncFunction
        }
        Thread {
            try {
                ExternalStorageFiles.unzipArchive(zipPath, destDir) { current, total, entryName ->
                    module.sendEvent(
                        "onArchiveImportProgress",
                        mapOf(
                            "phase" to "unzip",
                            "current" to current,
                            "total" to total,
                            "detail" to entryName
                        )
                    )
                }
                promise.resolve(null)
            } catch (oom: OutOfMemoryError) {
                rejectOom(promise, "nativeUnzipArchive", oom)
            } catch (e: Exception) {
                promise.reject("E_UNZIP", e.message ?: "unzip failed", e)
            }
        }.start()
    }

    AsyncFunction("nativeZipArchiveExport") {
        storageRoot: String,
        supplementRoot: String?,
        outputZip: String,
        promise: Promise
    ->
        val context = module.appContext.reactContext
        if (context == null) {
            promise.reject("E_NO_CONTEXT", "React context is null", null)
            return@AsyncFunction
        }
        Thread {
            try {
                val result = ExternalStorageFiles.zipArchiveExport(
                    context,
                    storageRoot,
                    supplementRoot,
                    outputZip
                )
                promise.resolve(result)
            } catch (oom: OutOfMemoryError) {
                rejectOom(promise, "nativeZipArchiveExport", oom)
            } catch (e: Exception) {
                promise.reject("E_ZIP_EXPORT", e.message ?: "zip export failed", e)
            }
        }.start()
    }

    AsyncFunction("nativeCopyArchiveExtractToRoot") { extractDir: String, rootDir: String, promise: Promise ->
        val context = module.appContext.reactContext
        if (context == null) {
            promise.reject("E_NO_CONTEXT", "React context is null", null)
            return@AsyncFunction
        }
        Thread {
            try {
                ExternalStorageFiles.copyArchiveExtractToRoot(context, extractDir, rootDir)
                promise.resolve(null)
            } catch (oom: OutOfMemoryError) {
                rejectOom(promise, "nativeCopyArchiveExtractToRoot", oom)
            } catch (e: Exception) {
                promise.reject("E_ARCHIVE_COPY", e.message ?: "archive copy failed", e)
            }
        }.start()
    }

    Function("externalMove") { fromPath: String, toPath: String ->
        val context = module.appContext.reactContext ?: throw Exception("React context is null")
        ExternalStorageFiles.movePath(context, fromPath, toPath)
    }

    AsyncFunction("externalMoveAsync") { fromPath: String, toPath: String, promise: Promise ->
        module.runFsAsync(promise, "E_EXTERNAL_MOVE", "externalMove failed") { ctx ->
            ExternalStorageFiles.movePath(ctx, fromPath, toPath)
            null
        }
    }

    Function("externalCopy") { fromPath: String, toPath: String ->
        val context = module.appContext.reactContext ?: throw Exception("React context is null")
        ExternalStorageFiles.copyPath(context, fromPath, toPath)
    }

    /** 在后台线程复制，避免大目录迁移阻塞 RN 主线程导致闪退 */
    AsyncFunction("externalCopyAsync") { fromPath: String, toPath: String, promise: Promise ->
        val context = module.appContext.reactContext
        if (context == null) {
            promise.reject("E_NO_CONTEXT", "React context is null", null)
            return@AsyncFunction
        }
        Thread {
            try {
                ExternalStorageFiles.copyPath(context, fromPath, toPath)
                promise.resolve(null)
            } catch (oom: OutOfMemoryError) {
                rejectOom(promise, "externalCopyAsync", oom)
            } catch (e: Exception) {
                promise.reject("E_EXTERNAL_COPY", e.message ?: "external copy failed", e)
            }
        }.start()
    }

    /** 外部存储 ↔ 沙盒等任意路径间流式复制（后台线程） */
    AsyncFunction("externalCopyFileAsync") { fromPath: String, toPath: String, promise: Promise ->
        val context = module.appContext.reactContext
        if (context == null) {
            promise.reject("E_NO_CONTEXT", "React context is null", null)
            return@AsyncFunction
        }
        Thread {
            try {
                ExternalStorageFiles.copyFileAny(context, fromPath, toPath)
                promise.resolve(null)
            } catch (oom: OutOfMemoryError) {
                rejectOom(promise, "externalCopyFileAsync", oom)
            } catch (e: Exception) {
                promise.reject("E_EXTERNAL_COPY_FILE", e.message ?: "external copy file failed", e)
            }
        }.start()
    }

    /** 旧版升级：整棵 BaiShou_Root 流式复制到外部目录（后台线程，避免大文件进 JS 堆 OOM） */
    AsyncFunction("nativeCopyStorageRootAsync") { sourceRoot: String, targetRoot: String, promise: Promise ->
        val context = module.appContext.reactContext
        if (context == null) {
            promise.reject("E_NO_CONTEXT", "React context is null", null)
            return@AsyncFunction
        }
        Thread {
            try {
                ExternalStorageFiles.copyStorageRootContents(context, sourceRoot, targetRoot) { itemName ->
                    module.sendEvent(
                        "onStorageRootCopyProgress",
                        mapOf("itemName" to itemName)
                    )
                }
                promise.resolve(null)
            } catch (oom: OutOfMemoryError) {
                rejectOom(promise, "nativeCopyStorageRootAsync", oom)
            } catch (e: Exception) {
                promise.reject("E_STORAGE_ROOT_COPY", e.message ?: "storage root copy failed", e)
            }
        }.start()
    }
}
