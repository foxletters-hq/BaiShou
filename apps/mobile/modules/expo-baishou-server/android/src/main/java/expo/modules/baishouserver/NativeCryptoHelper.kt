package expo.modules.baishouserver

import android.util.Base64
import java.security.MessageDigest
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec

/**
 * Android 原生 PBKDF2-HMAC-SHA256 实现：
 * 1. 优先走系统 Conscrypt/BoringSSL 原生 `SecretKeyFactory("PBKDF2WithHmacSHA256")`（210,000 轮约 20–50ms）；
 * 2. 进程首次调用前用 ASCII 与中文/Emoji UTF-8 探针向量严格校验 Provider 编码一致性，防止老旧 ROM 或非 UTF-8
 *    实现导致跨端密钥不匹配；
 * 3. Android 7 (API 24–25)、空密码/空盐或探针不匹配时自动回退至 ART 原生 Kotlin midstate PBKDF2（同样字节级一致）。
 */
internal object NativeCryptoHelper {
    private const val PBKDF2_ALGORITHM = "PBKDF2WithHmacSHA256"
    private const val MAX_ITERATIONS = 10_000_000
    private const val MAX_KEY_BYTES = 1024

    // RFC 6070: PBKDF2-HMAC-SHA256("password", "salt", 2, 32)
    private const val PROBE_ASCII_EXPECTED_HEX =
        "ae4d0c95af6b46d32d0adff928f06dd02a303f8ef3c251dfd6e2d85a95474c43"

    // Node crypto.pbkdf2Sync("白守😀", 0102030405060708, 2, 32, "sha256")
    private const val PROBE_UTF8_PASSWORD = "\u767D\u5B88\uD83D\uDE00"
    private val PROBE_UTF8_SALT = byteArrayOf(1, 2, 3, 4, 5, 6, 7, 8)
    private const val PROBE_UTF8_EXPECTED_HEX =
        "a9ed0f287177ef9b22d5fc7667c4391c3df1810c04093659c0649a6a1384ec75"

    private data class ProviderSupport(val asciiOk: Boolean, val utf8Ok: Boolean)

    @Volatile
    private var cachedSupport: ProviderSupport? = null

    private val SHA256_K = intArrayOf(
        0x428a2f98, 0x71374491, 0xb5c0fbcf.toInt(), 0xe9b5dba5.toInt(),
        0x3956c25b, 0x59f111f1, 0x923f82a4.toInt(), 0xab1c5ed5.toInt(),
        0xd807aa98.toInt(), 0x12835b01, 0x243185be, 0x550c7dc3,
        0x72be5d74, 0x80deb1fe.toInt(), 0x9bdc06a7.toInt(), 0xc19bf174.toInt(),
        0xe49b69c1.toInt(), 0xefbe4786.toInt(), 0x0fc19dc6, 0x240ca1cc,
        0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152.toInt(), 0xa831c66d.toInt(), 0xb00327c8.toInt(), 0xbf597fc7.toInt(),
        0xc6e00bf3.toInt(), 0xd5a79147.toInt(), 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
        0x650a7354, 0x766a0abb, 0x81c2c92e.toInt(), 0x92722c85.toInt(),
        0xa2bfe8a1.toInt(), 0xa81a664b.toInt(), 0xc24b8b70.toInt(), 0xc76c51a3.toInt(),
        0xd192e819.toInt(), 0xd6990624.toInt(), 0xf40e3585.toInt(), 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5,
        0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814.toInt(), 0x8cc70208.toInt(),
        0x90befffa.toInt(), 0xa4506ceb.toInt(), 0xbef9a3f7.toInt(), 0xc67178f2.toInt()
    )

    private const val H0 = 0x6a09e667
    private const val H1 = 0xbb67ae85.toInt()
    private const val H2 = 0x3c6ef372
    private const val H3 = 0xa54ff53a.toInt()
    private const val H4 = 0x510e527f
    private const val H5 = 0x9b05688c.toInt()
    private const val H6 = 0x1f83d9ab
    private const val H7 = 0x5be0cd19

    fun derivePbkdf2Sha256Base64(
        password: String,
        saltBase64: String,
        iterations: Int,
        keyByteLength: Int
    ): String {
        val saltBytes = Base64.decode(saltBase64, Base64.DEFAULT)
        val derived = derivePbkdf2Sha256Bytes(password, saltBytes, iterations, keyByteLength)
        return Base64.encodeToString(derived, Base64.NO_WRAP)
    }

    internal fun derivePbkdf2Sha256Bytes(
        password: String,
        saltBytes: ByteArray,
        iterations: Int,
        keyByteLength: Int
    ): ByteArray {
        require(iterations in 1..MAX_ITERATIONS) {
            "PBKDF2 iterations out of range: $iterations"
        }
        require(keyByteLength in 1..MAX_KEY_BYTES) {
            "PBKDF2 keyByteLength out of range: $keyByteLength"
        }

        if (password.isNotEmpty() && saltBytes.isNotEmpty()) {
            val support = getProviderSupport()
            val canUseJca = if (isPureAscii(password)) support.asciiOk else support.utf8Ok
            if (canUseJca) {
                try {
                    val jcaBytes = deriveViaJca(password, saltBytes, iterations, keyByteLength)
                    if (jcaBytes.size == keyByteLength) {
                        return jcaBytes
                    }
                } catch (_: Throwable) {
                    // 某些设备 Provider 异常时回退到同字节兼容的 ART 原生 Kotlin 实现
                }
            }
        }

        return derivePbkdf2Sha256Kotlin(
            password.toByteArray(Charsets.UTF_8),
            saltBytes,
            iterations,
            keyByteLength
        )
    }

    private fun isPureAscii(text: String): Boolean {
        for (i in 0 until text.length) {
            if (text[i].code > 0x7F) return false
        }
        return true
    }

    private fun getProviderSupport(): ProviderSupport {
        cachedSupport?.let { return it }
        synchronized(this) {
            cachedSupport?.let { return it }
            val asciiOk = try {
                val actual = deriveViaJca("password", "salt".toByteArray(Charsets.UTF_8), 2, 32)
                bytesToHex(actual) == PROBE_ASCII_EXPECTED_HEX
            } catch (_: Throwable) {
                false
            }
            val utf8Ok = if (!asciiOk) {
                false
            } else {
                try {
                    val actual = deriveViaJca(PROBE_UTF8_PASSWORD, PROBE_UTF8_SALT, 2, 32)
                    bytesToHex(actual) == PROBE_UTF8_EXPECTED_HEX
                } catch (_: Throwable) {
                    false
                }
            }
            val resolved = ProviderSupport(asciiOk = asciiOk, utf8Ok = utf8Ok)
            cachedSupport = resolved
            return resolved
        }
    }

    private fun deriveViaJca(
        password: String,
        saltBytes: ByteArray,
        iterations: Int,
        keyByteLength: Int
    ): ByteArray {
        val factory = SecretKeyFactory.getInstance(PBKDF2_ALGORITHM)
        val spec = PBEKeySpec(password.toCharArray(), saltBytes, iterations, keyByteLength * 8)
        return try {
            factory.generateSecret(spec).encoded
        } finally {
            spec.clearPassword()
        }
    }

    private fun bytesToHex(bytes: ByteArray): String {
        val chars = CharArray(bytes.size * 2)
        val hex = "0123456789abcdef"
        for (i in bytes.indices) {
            val v = bytes[i].toInt() and 0xFF
            chars[i * 2] = hex[v ushr 4]
            chars[i * 2 + 1] = hex[v and 0x0F]
        }
        return String(chars)
    }

    /**
     * 零堆分配 ART 原生 Kotlin PBKDF2-HMAC-SHA256（RFC 2898）：
     * 预计算 HMAC ipad / opad midstate，供 Android 7 或非 UTF-8 Provider 兜底，严格按 UTF-8 字节计算。
     */
    internal fun derivePbkdf2Sha256Kotlin(
        passwordBytes: ByteArray,
        saltBytes: ByteArray,
        iterations: Int,
        keyByteLength: Int
    ): ByteArray {
        val keyBytes = if (passwordBytes.size > 64) {
            MessageDigest.getInstance("SHA-256").digest(passwordBytes)
        } else {
            passwordBytes
        }

        val w = IntArray(64)
        val innerMid = IntArray(8)
        val outerMid = IntArray(8)
        val padBlock = ByteArray(64)

        for (i in 0 until 64) {
            padBlock[i] = ((if (i < keyBytes.size) keyBytes[i].toInt() else 0) xor 0x36).toByte()
        }
        resetState(innerMid)
        compressBlock(innerMid, padBlock, 0, w)

        for (i in 0 until 64) {
            padBlock[i] = ((if (i < keyBytes.size) keyBytes[i].toInt() else 0) xor 0x5c).toByte()
        }
        resetState(outerMid)
        compressBlock(outerMid, padBlock, 0, w)

        val blocks = (keyByteLength + 31) / 32
        val out = ByteArray(blocks * 32)
        val saltBlock = ByteArray(saltBytes.size + 4)
        System.arraycopy(saltBytes, 0, saltBlock, 0, saltBytes.size)

        val u = IntArray(8)
        val t = IntArray(8)
        val state = IntArray(8)
        val tail = ByteArray(128)

        for (blockIdx in 1..blocks) {
            saltBlock[saltBytes.size] = (blockIdx ushr 24).toByte()
            saltBlock[saltBytes.size + 1] = (blockIdx ushr 16).toByte()
            saltBlock[saltBytes.size + 2] = (blockIdx ushr 8).toByte()
            saltBlock[saltBytes.size + 3] = blockIdx.toByte()

            hmacFirstBlock(innerMid, outerMid, saltBlock, u, w, tail)
            System.arraycopy(u, 0, t, 0, 8)

            // 固定 96B（64B pad + 32B digest = 768 bits）尾部填充常量，循环内只需覆写 w[0..7]
            w[8] = 0x80000000.toInt()
            w[9] = 0
            w[10] = 0
            w[11] = 0
            w[12] = 0
            w[13] = 0
            w[14] = 0
            w[15] = 768

            for (iter in 1 until iterations) {
                for (i in 0 until 8) w[i] = u[i]
                System.arraycopy(innerMid, 0, state, 0, 8)
                compressSchedule(state, w)

                for (i in 0 until 8) w[i] = state[i]
                System.arraycopy(outerMid, 0, u, 0, 8)
                compressSchedule(u, w)

                for (i in 0 until 8) t[i] = t[i] xor u[i]
            }

            val base = (blockIdx - 1) * 32
            for (i in 0 until 8) {
                val word = t[i]
                out[base + i * 4] = (word ushr 24).toByte()
                out[base + i * 4 + 1] = (word ushr 16).toByte()
                out[base + i * 4 + 2] = (word ushr 8).toByte()
                out[base + i * 4 + 3] = word.toByte()
            }
        }

        return if (out.size == keyByteLength) out else out.copyOf(keyByteLength)
    }

    private fun resetState(state: IntArray) {
        state[0] = H0
        state[1] = H1
        state[2] = H2
        state[3] = H3
        state[4] = H4
        state[5] = H5
        state[6] = H6
        state[7] = H7
    }

    private fun hmacFirstBlock(
        innerMid: IntArray,
        outerMid: IntArray,
        data: ByteArray,
        outWords: IntArray,
        w: IntArray,
        tail: ByteArray
    ) {
        System.arraycopy(innerMid, 0, outWords, 0, 8)
        val len = data.size
        val fullEnd = len and 63.inv()
        var offset = 0
        while (offset < fullEnd) {
            compressBlock(outWords, data, offset, w)
            offset += 64
        }

        val tailLen = len - fullEnd
        tail.fill(0)
        if (tailLen > 0) {
            System.arraycopy(data, fullEnd, tail, 0, tailLen)
        }
        tail[tailLen] = 0x80.toByte()
        val totalBits = (64L + len.toLong()) shl 3
        val lenPos = if (tailLen < 56) 56 else 120
        writeLongBigEndian(tail, lenPos, totalBits)
        compressBlock(outWords, tail, 0, w)
        if (tailLen >= 56) {
            compressBlock(outWords, tail, 64, w)
        }

        for (i in 0 until 8) w[i] = outWords[i]
        w[8] = 0x80000000.toInt()
        w[9] = 0
        w[10] = 0
        w[11] = 0
        w[12] = 0
        w[13] = 0
        w[14] = 0
        w[15] = 768
        System.arraycopy(outerMid, 0, outWords, 0, 8)
        compressSchedule(outWords, w)
    }

    private fun writeLongBigEndian(buf: ByteArray, offset: Int, value: Long) {
        buf[offset] = (value ushr 56).toByte()
        buf[offset + 1] = (value ushr 48).toByte()
        buf[offset + 2] = (value ushr 40).toByte()
        buf[offset + 3] = (value ushr 32).toByte()
        buf[offset + 4] = (value ushr 24).toByte()
        buf[offset + 5] = (value ushr 16).toByte()
        buf[offset + 6] = (value ushr 8).toByte()
        buf[offset + 7] = value.toByte()
    }

    private fun compressBlock(state: IntArray, data: ByteArray, offset: Int, w: IntArray) {
        for (i in 0 until 16) {
            val base = offset + i * 4
            w[i] = ((data[base].toInt() and 0xFF) shl 24) or
                ((data[base + 1].toInt() and 0xFF) shl 16) or
                ((data[base + 2].toInt() and 0xFF) shl 8) or
                (data[base + 3].toInt() and 0xFF)
        }
        compressSchedule(state, w)
    }

    private fun compressSchedule(state: IntArray, w: IntArray) {
        for (t in 16 until 64) {
            val w15 = w[t - 15]
            val s0 = ((w15 ushr 7) or (w15 shl 25)) xor
                ((w15 ushr 18) or (w15 shl 14)) xor
                (w15 ushr 3)
            val w2 = w[t - 2]
            val s1 = ((w2 ushr 17) or (w2 shl 15)) xor
                ((w2 ushr 19) or (w2 shl 13)) xor
                (w2 ushr 10)
            w[t] = w[t - 16] + s0 + w[t - 7] + s1
        }

        var a = state[0]
        var b = state[1]
        var c = state[2]
        var d = state[3]
        var e = state[4]
        var f = state[5]
        var g = state[6]
        var h = state[7]

        for (t in 0 until 64) {
            val s1 = ((e ushr 6) or (e shl 26)) xor
                ((e ushr 11) or (e shl 21)) xor
                ((e ushr 25) or (e shl 7))
            val ch = (e and f) xor (e.inv() and g)
            val temp1 = h + s1 + ch + SHA256_K[t] + w[t]
            val s0 = ((a ushr 2) or (a shl 30)) xor
                ((a ushr 13) or (a shl 19)) xor
                ((a ushr 22) or (a shl 10))
            val maj = (a and b) xor (a and c) xor (b and c)
            val temp2 = s0 + maj

            h = g
            g = f
            f = e
            e = d + temp1
            d = c
            c = b
            b = a
            a = temp1 + temp2
        }

        state[0] += a
        state[1] += b
        state[2] += c
        state[3] += d
        state[4] += e
        state[5] += f
        state[6] += g
        state[7] += h
    }
}
