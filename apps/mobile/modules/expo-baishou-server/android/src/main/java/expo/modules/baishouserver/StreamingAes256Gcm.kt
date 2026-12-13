package expo.modules.baishouserver

import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.security.MessageDigest
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher
import javax.crypto.spec.IvParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * 固定 64KB 缓冲区的流式 AES-256-GCM 引擎（NIST SP 800-38D）：
 * - 与 WebCrypto / `@baishou/shared` `encryptPayloadWithDekHex` / `decryptPayloadWithDekHex` 100% 字节级兼容
 *   （12 字节随机 IV，无 AAD，末尾紧随 16 字节 128-bit GCM Tag）；
 * - 采用 JCA 硬件加速 `AES/CTR/NoPadding`（起始计数器 `iv12 || 0x00000002`）配合流式 4-bit Shoup `GHASH`，
 *   彻底规避 Android Conscrypt `OpenSSLAeadCipher` 与 OpenJDK `GCMDecrypt` 在 `update()` 中将整份百兆文件缓存进 Java 堆导致 OOM。
 */
internal object StreamingAes256Gcm {
  const val STREAM_BUFFER_BYTES = 64 * 1024
  const val AES_KEY_BYTES = 32
  const val GCM_IV_BYTES = 12
  const val GCM_TAG_BYTES = 16
  private const val MAX_GCM_PLAINTEXT_BYTES: Long = ((1L shl 32) - 2L) * 16L

  private val HEX_CHARS = "0123456789abcdef".toCharArray()

  private val REDUCE_4BIT = IntArray(16).also { table ->
    for (rem in 0 until 16) {
      var r0 = 0
      var r3 = rem
      for (bit in 0 until 4) {
        val lsb = r3 and 1
        r3 = r3 ushr 1
        r0 = (r0 ushr 1) xor (if (lsb != 0) 0xe1000000.toInt() else 0)
      }
      table[rem] = r0
    }
  }

  data class StreamEncryptResult(
    val ciphertextByteLength: Long,
    val sha256Hex: String,
    val ivHex: String,
    val plaintextMd5Hex: String
  )

  fun bytesToLowerHex(bytes: ByteArray): String {
    val out = CharArray(bytes.size * 2)
    for (i in bytes.indices) {
      val v = bytes[i].toInt() and 0xff
      out[i * 2] = HEX_CHARS[v ushr 4]
      out[i * 2 + 1] = HEX_CHARS[v and 0x0f]
    }
    return String(out)
  }

  fun decodeHexStrict(rawHex: String, expectedBytes: Int, label: String): ByteArray {
    val cleaned = rawHex.trim().replace("-", "").replace(" ", "")
    if (cleaned.length != expectedBytes * 2) {
      throw IllegalArgumentException(
        "Invalid $label hex length: expected ${expectedBytes * 2} chars, got ${cleaned.length}"
      )
    }
    val out = ByteArray(expectedBytes)
    for (i in 0 until expectedBytes) {
      val hi = Character.digit(cleaned[i * 2], 16)
      val lo = Character.digit(cleaned[i * 2 + 1], 16)
      if (hi < 0 || lo < 0) {
        throw IllegalArgumentException("Invalid $label hex character at byte $i")
      }
      out[i] = ((hi shl 4) or lo).toByte()
    }
    return out
  }

  private fun readBeInt(buf: ByteArray, offset: Int): Int =
    ((buf[offset].toInt() and 0xff) shl 24) or
      ((buf[offset + 1].toInt() and 0xff) shl 16) or
      ((buf[offset + 2].toInt() and 0xff) shl 8) or
      (buf[offset + 3].toInt() and 0xff)

  private fun writeBeInt(buf: ByteArray, offset: Int, value: Int) {
    buf[offset] = (value ushr 24).toByte()
    buf[offset + 1] = (value ushr 16).toByte()
    buf[offset + 2] = (value ushr 8).toByte()
    buf[offset + 3] = value.toByte()
  }

  private class StreamingGhash(hSubkey16: ByteArray) {
    private val hTable = IntArray(64)
    private val partialBlock = ByteArray(16)
    private var partialLen = 0
    private var totalBytes = 0L
    private var y0 = 0
    private var y1 = 0
    private var y2 = 0
    private var y3 = 0

    init {
      var h0 = readBeInt(hSubkey16, 0)
      var h1 = readBeInt(hSubkey16, 4)
      var h2 = readBeInt(hSubkey16, 8)
      var h3 = readBeInt(hSubkey16, 12)

      var idx = 8
      while (idx >= 1) {
        val base = idx * 4
        hTable[base] = h0
        hTable[base + 1] = h1
        hTable[base + 2] = h2
        hTable[base + 3] = h3

        val lsb = h3 and 1
        h3 = (h3 ushr 1) or (h2 shl 31)
        h2 = (h2 ushr 1) or (h1 shl 31)
        h1 = (h1 ushr 1) or (h0 shl 31)
        h0 = (h0 ushr 1) xor (if (lsb != 0) 0xe1000000.toInt() else 0)
        idx = idx ushr 1
      }

      var b = 2
      while (b <= 8) {
        val bOff = b * 4
        val b0 = hTable[bOff]
        val b1 = hTable[bOff + 1]
        val b2 = hTable[bOff + 2]
        val b3 = hTable[bOff + 3]
        for (k in 1 until b) {
          val kOff = k * 4
          val dst = (b or k) * 4
          hTable[dst] = b0 xor hTable[kOff]
          hTable[dst + 1] = b1 xor hTable[kOff + 1]
          hTable[dst + 2] = b2 xor hTable[kOff + 2]
          hTable[dst + 3] = b3 xor hTable[kOff + 3]
        }
        b = b shl 1
      }
    }

    private fun mulH() {
      var z0 = 0
      var z1 = 0
      var z2 = 0
      var z3 = 0
      for (wIdx in 3 downTo 0) {
        var word = when (wIdx) {
          3 -> y3
          2 -> y2
          1 -> y1
          else -> y0
        }
        for (nib in 0 until 8) {
          val rem = z3 and 0x0f
          z3 = (z3 ushr 4) or (z2 shl 28)
          z2 = (z2 ushr 4) or (z1 shl 28)
          z1 = (z1 ushr 4) or (z0 shl 28)
          z0 = (z0 ushr 4) xor REDUCE_4BIT[rem]

          val tOff = (word and 0x0f) * 4
          z0 = z0 xor hTable[tOff]
          z1 = z1 xor hTable[tOff + 1]
          z2 = z2 xor hTable[tOff + 2]
          z3 = z3 xor hTable[tOff + 3]
          word = word ushr 4
        }
      }
      y0 = z0
      y1 = z1
      y2 = z2
      y3 = z3
    }

    private fun absorbBlock(buf: ByteArray, offset: Int) {
      y0 = y0 xor readBeInt(buf, offset)
      y1 = y1 xor readBeInt(buf, offset + 4)
      y2 = y2 xor readBeInt(buf, offset + 8)
      y3 = y3 xor readBeInt(buf, offset + 12)
      mulH()
    }

    fun update(data: ByteArray, startOffset: Int, length: Int) {
      if (length <= 0) return
      totalBytes += length.toLong()
      var pos = startOffset
      var rem = length

      if (partialLen > 0) {
        val take = (16 - partialLen).coerceAtMost(rem)
        System.arraycopy(data, pos, partialBlock, partialLen, take)
        partialLen += take
        pos += take
        rem -= take
        if (partialLen == 16) {
          absorbBlock(partialBlock, 0)
          partialLen = 0
        }
      }

      while (rem >= 16) {
        absorbBlock(data, pos)
        pos += 16
        rem -= 16
      }

      if (rem > 0) {
        System.arraycopy(data, pos, partialBlock, 0, rem)
        partialLen = rem
      }
    }

    fun finishTag(tagMask16: ByteArray): ByteArray {
      if (partialLen > 0) {
        for (i in partialLen until 16) {
          partialBlock[i] = 0
        }
        absorbBlock(partialBlock, 0)
        partialLen = 0
      }
      val cipherBitLen = totalBytes shl 3
      y2 = y2 xor (cipherBitLen ushr 32).toInt()
      y3 = y3 xor cipherBitLen.toInt()
      mulH()

      val out = ByteArray(GCM_TAG_BYTES)
      writeBeInt(out, 0, y0)
      writeBeInt(out, 4, y1)
      writeBeInt(out, 8, y2)
      writeBeInt(out, 12, y3)
      for (i in 0 until GCM_TAG_BYTES) {
        out[i] = (out[i].toInt() xor tagMask16[i].toInt()).toByte()
      }
      return out
    }
  }

  private fun initGcmPrimitives(
    dekBytes: ByteArray,
    ivBytes: ByteArray
  ): Triple<Cipher, StreamingGhash, ByteArray> {
    require(dekBytes.size == AES_KEY_BYTES) { "AES-256 key must be 32 bytes" }
    require(ivBytes.size == GCM_IV_BYTES) { "GCM IV must be 12 bytes" }

    val keySpec = SecretKeySpec(dekBytes, "AES")
    val ecb = Cipher.getInstance("AES/ECB/NoPadding")
    ecb.init(Cipher.ENCRYPT_MODE, keySpec)
    val hSubkey = ecb.doFinal(ByteArray(16))

    val j0 = ByteArray(16)
    System.arraycopy(ivBytes, 0, j0, 0, GCM_IV_BYTES)
    j0[15] = 1
    val tagMask = ecb.doFinal(j0)

    val ctrIv = ByteArray(16)
    System.arraycopy(ivBytes, 0, ctrIv, 0, GCM_IV_BYTES)
    ctrIv[15] = 2
    val ctr = Cipher.getInstance("AES/CTR/NoPadding")
    ctr.init(Cipher.ENCRYPT_MODE, keySpec, IvParameterSpec(ctrIv))

    return Triple(ctr, StreamingGhash(hSubkey), tagMask)
  }

  fun encryptStream(
    input: InputStream,
    output: OutputStream,
    dekBytes: ByteArray,
    ivBytes: ByteArray,
    readChunkBytes: Int = STREAM_BUFFER_BYTES,
    isCancelled: (() -> Boolean)? = null
  ): StreamEncryptResult {
    val (ctr, ghash, tagMask) = initGcmPrimitives(dekBytes, ivBytes)
    val md5 = MessageDigest.getInstance("MD5")
    val sha256 = MessageDigest.getInstance("SHA-256")

    val chunkSize = readChunkBytes.coerceIn(1, STREAM_BUFFER_BYTES)
    val inBuf = ByteArray(chunkSize)
    var outBuf = ByteArray(chunkSize + 32)
    var plainTotal = 0L
    var cipherTotal = 0L

    var readLen: Int
    while (input.read(inBuf).also { readLen = it } != -1) {
      if (isCancelled?.invoke() == true || Thread.currentThread().isInterrupted) {
        throw IOException("E2EE encrypt canceled")
      }
      if (readLen == 0) continue
      plainTotal += readLen.toLong()
      if (plainTotal > MAX_GCM_PLAINTEXT_BYTES) {
        throw IOException("EFBIG: Plaintext exceeds AES-GCM maximum stream size")
      }
      md5.update(inBuf, 0, readLen)

      val needed = ctr.getOutputSize(readLen)
      if (outBuf.size < needed) {
        outBuf = ByteArray(needed)
      }
      val produced = ctr.update(inBuf, 0, readLen, outBuf, 0)
      if (produced > 0) {
        output.write(outBuf, 0, produced)
        sha256.update(outBuf, 0, produced)
        ghash.update(outBuf, 0, produced)
        cipherTotal += produced.toLong()
      }
    }

    val finalNeeded = ctr.getOutputSize(0)
    if (outBuf.size < finalNeeded) {
      outBuf = ByteArray(finalNeeded)
    }
    val finalProduced = ctr.doFinal(outBuf, 0)
    if (finalProduced > 0) {
      output.write(outBuf, 0, finalProduced)
      sha256.update(outBuf, 0, finalProduced)
      ghash.update(outBuf, 0, finalProduced)
      cipherTotal += finalProduced.toLong()
    }

    val tag = ghash.finishTag(tagMask)
    output.write(tag, 0, GCM_TAG_BYTES)
    sha256.update(tag, 0, GCM_TAG_BYTES)
    cipherTotal += GCM_TAG_BYTES.toLong()
    output.flush()

    return StreamEncryptResult(
      ciphertextByteLength = cipherTotal,
      sha256Hex = bytesToLowerHex(sha256.digest()),
      ivHex = bytesToLowerHex(ivBytes),
      plaintextMd5Hex = bytesToLowerHex(md5.digest())
    )
  }

  fun decryptStream(
    cipherInput: InputStream,
    plainOutput: OutputStream,
    dekBytes: ByteArray,
    ivBytes: ByteArray,
    readChunkBytes: Int = STREAM_BUFFER_BYTES,
    isCancelled: (() -> Boolean)? = null
  ): Long {
    val (ctr, ghash, tagMask) = initGcmPrimitives(dekBytes, ivBytes)
    val chunkSize = readChunkBytes.coerceIn(1, STREAM_BUFFER_BYTES)
    val inBuf = ByteArray(chunkSize)
    var outBuf = ByteArray(chunkSize + 32)
    val tailTag = ByteArray(GCM_TAG_BYTES)
    var tailLen = 0
    var cipherBodyBytes = 0L
    var plainTotal = 0L

    fun feedCipherBodySlice(buf: ByteArray, offset: Int, len: Int) {
      if (len <= 0) return
      cipherBodyBytes += len.toLong()
      if (cipherBodyBytes > MAX_GCM_PLAINTEXT_BYTES) {
        throw IOException("EFBIG: Ciphertext exceeds AES-GCM maximum stream size")
      }
      ghash.update(buf, offset, len)
      val needed = ctr.getOutputSize(len)
      if (outBuf.size < needed) {
        outBuf = ByteArray(needed)
      }
      val produced = ctr.update(buf, offset, len, outBuf, 0)
      if (produced > 0) {
        plainOutput.write(outBuf, 0, produced)
        plainTotal += produced.toLong()
      }
    }

    var readLen: Int
    while (cipherInput.read(inBuf).also { readLen = it } != -1) {
      if (isCancelled?.invoke() == true || Thread.currentThread().isInterrupted) {
        throw IOException("E2EE decrypt canceled")
      }
      if (readLen == 0) continue

      val combined = tailLen + readLen
      if (combined <= GCM_TAG_BYTES) {
        System.arraycopy(inBuf, 0, tailTag, tailLen, readLen)
        tailLen = combined
      } else if (readLen >= GCM_TAG_BYTES) {
        if (tailLen > 0) {
          feedCipherBodySlice(tailTag, 0, tailLen)
        }
        val bodyInCurrent = readLen - GCM_TAG_BYTES
        if (bodyInCurrent > 0) {
          feedCipherBodySlice(inBuf, 0, bodyInCurrent)
        }
        System.arraycopy(inBuf, bodyInCurrent, tailTag, 0, GCM_TAG_BYTES)
        tailLen = GCM_TAG_BYTES
      } else {
        val emitFromTail = combined - GCM_TAG_BYTES
        feedCipherBodySlice(tailTag, 0, emitFromTail)
        val keepFromTail = tailLen - emitFromTail
        System.arraycopy(tailTag, emitFromTail, tailTag, 0, keepFromTail)
        System.arraycopy(inBuf, 0, tailTag, keepFromTail, readLen)
        tailLen = GCM_TAG_BYTES
      }
    }

    if (tailLen < GCM_TAG_BYTES) {
      throw AEADBadTagException(
        "AES-256-GCM ciphertext shorter than 16-byte authentication tag: unable to authenticate data"
      )
    }

    val expectedTag = ghash.finishTag(tagMask)
    if (!MessageDigest.isEqual(tailTag, expectedTag)) {
      throw AEADBadTagException(
        "AES-256-GCM authentication tag mismatch: unable to authenticate data"
      )
    }

    val finalNeeded = ctr.getOutputSize(0)
    if (outBuf.size < finalNeeded) {
      outBuf = ByteArray(finalNeeded)
    }
    val finalProduced = ctr.doFinal(outBuf, 0)
    if (finalProduced > 0) {
      plainOutput.write(outBuf, 0, finalProduced)
      plainTotal += finalProduced.toLong()
    }
    plainOutput.flush()
    return plainTotal
  }
}
