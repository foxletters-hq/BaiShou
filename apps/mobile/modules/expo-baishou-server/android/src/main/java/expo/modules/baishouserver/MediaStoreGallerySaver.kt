package expo.modules.baishouserver

import android.content.ContentValues
import android.content.Context
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.util.Log
import java.io.ByteArrayInputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

internal object MediaStoreGallerySaver {
    private const val TAG = "MediaStoreGallerySaver"
    private const val SUBFOLDER_NAME = "BaiShou"

    private data class ResolvedImageSource(
        val mimeType: String,
        val extension: String,
        val byteSize: Long?,
        val openStream: () -> InputStream
    )

    private fun normalizeMimeAndExt(rawMime: String?, fallbackName: String?): Pair<String, String> {
        val lowerMime = rawMime?.trim()?.lowercase(Locale.ROOT).orEmpty()
        val extFromName = fallbackName
            ?.substringBefore('?')
            ?.substringAfterLast('.', "")
            ?.lowercase(Locale.ROOT)
            .orEmpty()

        return when {
            lowerMime.contains("png") || extFromName == "png" -> "image/png" to "png"
            lowerMime.contains("webp") || extFromName == "webp" -> "image/webp" to "webp"
            lowerMime.contains("gif") || extFromName == "gif" -> "image/gif" to "gif"
            lowerMime.contains("bmp") || extFromName == "bmp" -> "image/bmp" to "bmp"
            lowerMime.contains("heic") || extFromName == "heic" -> "image/heic" to "heic"
            lowerMime.contains("heif") || extFromName == "heif" -> "image/heif" to "heif"
            lowerMime.contains("avif") || extFromName == "avif" -> "image/avif" to "avif"
            else -> "image/jpeg" to "jpg"
        }
    }

    private fun buildLocalPathCandidates(trimmed: String): List<String> {
        val normalizedScheme = if (trimmed.startsWith("file://", ignoreCase = true)) {
            "file://${trimmed.substring(7)}"
        } else {
            trimmed
        }
        val candidates = LinkedHashSet<String>()
        fun addCandidate(value: String) {
            val cleaned = value.trim()
            if (cleaned.isNotEmpty()) {
                candidates.add(cleaned)
            }
        }

        addCandidate(ExternalStorageFiles.uriToPath(normalizedScheme))

        val rawWithoutScheme = if (normalizedScheme.startsWith("file://")) {
            normalizedScheme.removePrefix("file://")
        } else {
            normalizedScheme
        }
        if (rawWithoutScheme.startsWith("/emulated/0")) {
            addCandidate("/storage$rawWithoutScheme")
        } else if (rawWithoutScheme.startsWith("storage/emulated/0")) {
            addCandidate("/$rawWithoutScheme")
        } else {
            addCandidate(rawWithoutScheme)
        }

        if (normalizedScheme.contains('?')) {
            val withoutQuery = normalizedScheme.substringBefore('?')
            addCandidate(ExternalStorageFiles.uriToPath(withoutQuery))
            addCandidate(withoutQuery.removePrefix("file://"))
        }

        return candidates.toList()
    }

    private fun resolveSource(context: Context, uriOrData: String): ResolvedImageSource {
        val trimmed = uriOrData.trim()
        if (trimmed.isEmpty()) {
            throw IllegalArgumentException("Empty image URI")
        }

        if (trimmed.startsWith("data:image/", ignoreCase = true)) {
            val commaIdx = trimmed.indexOf(',')
            if (commaIdx <= 0) {
                throw IllegalArgumentException("Malformed data:image URI")
            }
            val header = trimmed.substring(5, commaIdx) // e.g. image/png;base64
            val rawMime = header.substringBefore(';')
            val base64Payload = trimmed.substring(commaIdx + 1).replace(Regex("\\s+"), "")
            val bytes = Base64.decode(base64Payload, Base64.DEFAULT)
            if (bytes.isEmpty()) {
                throw IllegalArgumentException("Decoded image bytes are empty")
            }
            val (mime, ext) = normalizeMimeAndExt(rawMime, null)
            return ResolvedImageSource(mime, ext, bytes.size.toLong()) { ByteArrayInputStream(bytes) }
        }

        if (trimmed.startsWith("content://", ignoreCase = true)) {
            val parsed = Uri.parse(trimmed)
            val resolverMime = context.contentResolver.getType(parsed)
            val (mime, ext) = normalizeMimeAndExt(resolverMime, parsed.lastPathSegment)
            return ResolvedImageSource(mime, ext, null) {
                context.contentResolver.openInputStream(parsed)
                    ?: throw IllegalStateException("Cannot open content URI: $trimmed")
            }
        }

        if (trimmed.startsWith("http://", ignoreCase = true) || trimmed.startsWith("https://", ignoreCase = true)) {
            val connection = (URL(trimmed).openConnection() as HttpURLConnection).apply {
                connectTimeout = 15_000
                readTimeout = 30_000
                instanceFollowRedirects = true
            }
            val bytes = try {
                connection.inputStream.use { it.readBytes() }
            } finally {
                connection.disconnect()
            }
            if (bytes.isEmpty()) {
                throw IllegalStateException("Downloaded image is empty")
            }
            val (mime, ext) = normalizeMimeAndExt(connection.contentType, trimmed)
            return ResolvedImageSource(mime, ext, bytes.size.toLong()) { ByteArrayInputStream(bytes) }
        }

        val candidates = buildLocalPathCandidates(trimmed)
        for (candidate in candidates) {
            val file = File(candidate)
            if (file.isFile) {
                val (mime, ext) = normalizeMimeAndExt(null, file.name)
                return ResolvedImageSource(mime, ext, file.length()) { FileInputStream(file) }
            }
        }

        if (StorageTreeAccess.hasPersistedTree(context)) {
            for (candidate in candidates) {
                if (!StorageTreeAccess.isPathUnderTree(context, candidate)) continue
                val treeFile = StorageTreeAccess.resolveReadableFile(context, candidate) ?: continue
                val resolverMime = context.contentResolver.getType(treeFile.uri)
                val (mime, ext) = normalizeMimeAndExt(
                    resolverMime,
                    treeFile.name ?: candidate.substringAfterLast('/')
                )
                return ResolvedImageSource(mime, ext, treeFile.byteSize) {
                    context.contentResolver.openInputStream(treeFile.uri)
                        ?: throw IllegalStateException("Cannot open SAF image URI: ${treeFile.uri}")
                }
            }
        }

        val primaryPath = candidates.firstOrNull() ?: trimmed
        throw IllegalArgumentException("Image file not found: $primaryPath")
    }

    @Suppress("DEPRECATION")
    private fun queryFilePathForMediaUri(context: Context, uri: Uri): String? {
        return runCatching {
            context.contentResolver.query(
                uri,
                arrayOf(MediaStore.Images.Media.DATA),
                null,
                null,
                null
            )?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val idx = cursor.getColumnIndex(MediaStore.Images.Media.DATA)
                    if (idx >= 0) cursor.getString(idx)?.takeIf { it.isNotBlank() } else null
                } else {
                    null
                }
            }
        }.getOrNull()
    }

    private fun scanFileWithTimeout(
        context: Context,
        filePath: String,
        mimeType: String,
        timeoutMs: Long
    ): Uri? {
        val latch = CountDownLatch(1)
        val scannedUri = AtomicReference<Uri?>(null)
        runCatching {
            MediaScannerConnection.scanFile(
                context.applicationContext ?: context,
                arrayOf(filePath),
                arrayOf(mimeType)
            ) { _, uri ->
                scannedUri.set(uri)
                latch.countDown()
            }
            latch.await(timeoutMs, TimeUnit.MILLISECONDS)
        }
        return scannedUri.get()
    }

    private fun saveViaMediaStore(
        context: Context,
        source: ResolvedImageSource,
        displayName: String,
        title: String,
        nowMs: Long,
        collection: Uri,
        relativePath: String?
    ): String {
        val resolver = context.contentResolver
        val nowSec = nowMs / 1000L
        val values = ContentValues().apply {
            put(MediaStore.Images.Media.DISPLAY_NAME, displayName)
            put(MediaStore.Images.Media.TITLE, title)
            put(MediaStore.Images.Media.MIME_TYPE, source.mimeType)
            put(MediaStore.Images.Media.DATE_ADDED, nowSec)
            put(MediaStore.Images.Media.DATE_MODIFIED, nowSec)
            put(MediaStore.Images.Media.DATE_TAKEN, nowMs)
            if (source.byteSize != null && source.byteSize > 0L) {
                put(MediaStore.Images.Media.SIZE, source.byteSize)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                if (!relativePath.isNullOrBlank()) {
                    put(MediaStore.Images.Media.RELATIVE_PATH, relativePath)
                }
                put(MediaStore.Images.Media.IS_PENDING, 1)
            }
        }

        val insertedUri = resolver.insert(collection, values)
            ?: throw IllegalStateException("Failed to create MediaStore entry ($collection, $relativePath)")

        try {
            val writtenBytes = source.openStream().use { input ->
                val out = resolver.openOutputStream(insertedUri)
                    ?: throw IllegalStateException("Failed to open MediaStore output stream")
                out.use { output ->
                    val copied = input.copyTo(output, 64 * 1024)
                    output.flush()
                    copied
                }
            }
            if (writtenBytes <= 0L) {
                throw IllegalStateException("Written image bytes are empty")
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val completeValues = ContentValues().apply {
                    put(MediaStore.Images.Media.IS_PENDING, 0)
                    put(MediaStore.Images.Media.DATE_MODIFIED, System.currentTimeMillis() / 1000L)
                    put(MediaStore.Images.Media.SIZE, writtenBytes)
                }
                resolver.update(insertedUri, completeValues, null, null)
            }

            queryFilePathForMediaUri(context, insertedUri)?.let { diskPath ->
                scanFileWithTimeout(context, diskPath, source.mimeType, 1_200L)
            }
            return insertedUri.toString()
        } catch (e: Exception) {
            runCatching { resolver.delete(insertedUri, null, null) }
            throw e
        }
    }

    @Suppress("DEPRECATION")
    private fun saveViaPublicPicturesFile(
        context: Context,
        source: ResolvedImageSource,
        displayName: String
    ): String {
        val picturesRoot = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES)
        val candidateDirs = listOf(File(picturesRoot, SUBFOLDER_NAME), picturesRoot)
        var lastError: Exception? = null

        for (targetDir in candidateDirs) {
            var outFile: File? = null
            try {
                if (!targetDir.exists() && !targetDir.mkdirs() && !targetDir.isDirectory) {
                    throw IllegalStateException("Cannot create gallery directory: ${targetDir.absolutePath}")
                }
                outFile = File(targetDir, displayName)
                val writtenBytes = source.openStream().use { input ->
                    FileOutputStream(outFile).use { output ->
                        val copied = input.copyTo(output, 64 * 1024)
                        output.flush()
                        runCatching { output.fd.sync() }
                        copied
                    }
                }
                if (writtenBytes <= 0L) {
                    throw IllegalStateException("Written gallery file is empty")
                }
                val scannedUri = scanFileWithTimeout(context, outFile.absolutePath, source.mimeType, 3_000L)
                return scannedUri?.toString() ?: Uri.fromFile(outFile).toString()
            } catch (e: Exception) {
                lastError = e
                outFile?.let { runCatching { if (it.exists()) it.delete() } }
            }
        }

        throw lastError ?: IllegalStateException("Failed to save image to public Pictures directory")
    }

    fun saveImageToGallery(context: Context, uriOrData: String): String {
        val source = resolveSource(context, uriOrData)
        val nowMs = System.currentTimeMillis()
        val title = "${SUBFOLDER_NAME}_$nowMs"
        val displayName = "$title.${source.extension}"

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val primaryError = try {
                return saveViaMediaStore(
                    context = context,
                    source = source,
                    displayName = displayName,
                    title = title,
                    nowMs = nowMs,
                    collection = MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY),
                    relativePath = "${Environment.DIRECTORY_PICTURES}/$SUBFOLDER_NAME"
                )
            } catch (e: Exception) {
                Log.w(TAG, "Primary MediaStore save to Pictures/$SUBFOLDER_NAME failed: ${e.message}", e)
                e
            }

            val rootMediaStoreError = try {
                return saveViaMediaStore(
                    context = context,
                    source = source,
                    displayName = displayName,
                    title = title,
                    nowMs = nowMs,
                    collection = MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
                    relativePath = Environment.DIRECTORY_PICTURES
                )
            } catch (e: Exception) {
                Log.w(TAG, "Fallback MediaStore save to Pictures failed: ${e.message}", e)
                e
            }

            return try {
                saveViaPublicPicturesFile(context, source, displayName)
            } catch (fileError: Exception) {
                Log.e(TAG, "Public Pictures file fallback failed: ${fileError.message}", fileError)
                throw IllegalStateException(
                    "Failed to save image to gallery: ${primaryError.message ?: rootMediaStoreError.message ?: fileError.message}",
                    primaryError
                )
            }
        }

        val legacyFileError = try {
            return saveViaPublicPicturesFile(context, source, displayName)
        } catch (e: Exception) {
            Log.w(TAG, "Legacy public Pictures file save failed: ${e.message}", e)
            e
        }

        return try {
            saveViaMediaStore(
                context = context,
                source = source,
                displayName = displayName,
                title = title,
                nowMs = nowMs,
                collection = MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
                relativePath = null
            )
        } catch (mediaError: Exception) {
            Log.e(TAG, "Legacy MediaStore fallback failed: ${mediaError.message}", mediaError)
            throw IllegalStateException(
                "Failed to save image to gallery: ${legacyFileError.message ?: mediaError.message}",
                legacyFileError
            )
        }
    }
}
