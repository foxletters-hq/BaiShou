package expo.modules.baishouserver

import fi.iki.elonen.NanoHTTPD
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.security.MessageDigest
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

class StreamingE2eeFileCryptoTest {
  @get:Rule
  val tempFolder = TemporaryFolder()

  private val sampleDekHex =
    "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
  private val sampleIvHex = "aabbccddeeff001122334455"

  private fun deterministicBytes(length: Int): ByteArray {
    val out = ByteArray(length)
    for (i in 0 until length) {
      out[i] = ((i * 131 + 17) and 0xff).toByte()
    }
    return out
  }

  private fun jcaGcmEncrypt(plain: ByteArray, dekBytes: ByteArray, ivBytes: ByteArray): ByteArray {
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(dekBytes, "AES"), GCMParameterSpec(128, ivBytes))
    return cipher.doFinal(plain)
  }

  private fun jcaGcmDecrypt(cipherWithTag: ByteArray, dekBytes: ByteArray, ivBytes: ByteArray): ByteArray {
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(dekBytes, "AES"), GCMParameterSpec(128, ivBytes))
    return cipher.doFinal(cipherWithTag)
  }

  @Test
  fun matchesSharedJsCrossPlatformTestVectorsForEmptyAndMulti64KbChunks() {
    val dekBytes = StreamingE2eeFileCrypto.decodeHexStrict(sampleDekHex, 32, "DEK")
    val ivBytes = StreamingE2eeFileCrypto.decodeHexStrict(sampleIvHex, 12, "IV")

    // Vector 1: 0-byte empty file
    val emptyOut = ByteArrayOutputStream()
    val emptyRes = StreamingE2eeFileCrypto.encryptStream(
      ByteArrayInputStream(ByteArray(0)),
      emptyOut,
      dekBytes,
      ivBytes
    )
    assertEquals(16L, emptyRes.ciphertextByteLength)
    assertEquals("d41d8cd98f00b204e9800998ecf8427e", emptyRes.plaintextMd5Hex)
    assertEquals(
      "e0acbff84386fd1bd8e4f14958b8452e7f474a1cff723e75248db48ad96d76bd",
      emptyRes.sha256Hex
    )

    // Vector 2: 196,613 bytes (3 * 64KB + 5 bytes, spanning 4 64KB chunks)
    val multiPlain = deterministicBytes(196_613)
    val multiOut = ByteArrayOutputStream()
    val multiRes = StreamingE2eeFileCrypto.encryptStream(
      ByteArrayInputStream(multiPlain),
      multiOut,
      dekBytes,
      ivBytes
    )
    assertEquals(196_629L, multiRes.ciphertextByteLength)
    assertEquals("ebb4b8352570a67ef12a0bcd72adfd49", multiRes.plaintextMd5Hex)
    assertEquals(
      "ac09c442eb85d441fe64434ea284124e2464e8f2cecd46566bef0106f311393b",
      multiRes.sha256Hex
    )
  }

  @Test
  fun bidirectionalInteroperabilityWithJcaAesGcmAcrossBlockAndChunkBoundaries() {
    val dekBytes = StreamingE2eeFileCrypto.decodeHexStrict(sampleDekHex, 32, "DEK")
    val ivBytes = StreamingE2eeFileCrypto.decodeHexStrict(sampleIvHex, 12, "IV")
    val sizes = listOf(0, 1, 15, 16, 17, 31, 32, 1023, 65_535, 65_536, 65_537, 196_613, 524_299)
    val chunkSizes = listOf(StreamingE2eeFileCrypto.STREAM_BUFFER_BYTES, 1013, 7)

    for (size in sizes) {
      val plain = deterministicBytes(size)
      val expectedJcaCipher = jcaGcmEncrypt(plain, dekBytes, ivBytes)

      for (chunk in chunkSizes) {
        if (size > 4096 && chunk == 7) continue
        val cipherOut = ByteArrayOutputStream()
        val encRes = StreamingE2eeFileCrypto.encryptStream(
          input = ByteArrayInputStream(plain),
          output = cipherOut,
          dekBytes = dekBytes,
          ivBytes = ivBytes,
          readChunkBytes = chunk
        )
        val producedCipher = cipherOut.toByteArray()
        assertArrayEquals("Ciphertext mismatch at size=$size chunk=$chunk", expectedJcaCipher, producedCipher)
        assertEquals(expectedJcaCipher.size.toLong(), encRes.ciphertextByteLength)

        // JCA decrypts our streaming output
        assertArrayEquals(plain, jcaGcmDecrypt(producedCipher, dekBytes, ivBytes))

        // Our streaming decryptor decrypts JCA output
        val plainOut = ByteArrayOutputStream()
        val decLen = StreamingE2eeFileCrypto.decryptStream(
          cipherInput = ByteArrayInputStream(expectedJcaCipher),
          plainOutput = plainOut,
          dekBytes = dekBytes,
          ivBytes = ivBytes,
          readChunkBytes = chunk
        )
        assertEquals(size.toLong(), decLen)
        assertArrayEquals("Plaintext mismatch at size=$size chunk=$chunk", plain, plainOut.toByteArray())
      }
    }
  }

  @Test
  fun rejectsTamperedTagOrCiphertextOrTruncatedInput() {
    val dekBytes = StreamingE2eeFileCrypto.decodeHexStrict(sampleDekHex, 32, "DEK")
    val ivBytes = StreamingE2eeFileCrypto.decodeHexStrict(sampleIvHex, 12, "IV")
    val plain = deterministicBytes(150_000)
    val cipherBytes = jcaGcmEncrypt(plain, dekBytes, ivBytes)

    // 1. Tamper last byte of GCM tag
    val badTag = cipherBytes.copyOf().also { it[it.lastIndex] = (it[it.lastIndex].toInt() xor 0x01).toByte() }
    try {
      StreamingE2eeFileCrypto.decryptStream(
        ByteArrayInputStream(badTag),
        ByteArrayOutputStream(),
        dekBytes,
        ivBytes
      )
      fail("Expected AEADBadTagException for tampered tag")
    } catch (_: AEADBadTagException) {
      // expected
    }

    // 2. Tamper middle byte of ciphertext body
    val badBody = cipherBytes.copyOf().also { it[70_000] = (it[70_000].toInt() xor 0x80).toByte() }
    try {
      StreamingE2eeFileCrypto.decryptStream(
        ByteArrayInputStream(badBody),
        ByteArrayOutputStream(),
        dekBytes,
        ivBytes
      )
      fail("Expected AEADBadTagException for tampered body")
    } catch (_: AEADBadTagException) {
      // expected
    }

    // 3. Truncated ciphertext (< 16 bytes)
    try {
      StreamingE2eeFileCrypto.decryptStream(
        ByteArrayInputStream(ByteArray(15)),
        ByteArrayOutputStream(),
        dekBytes,
        ivBytes
      )
      fail("Expected AEADBadTagException for truncated ciphertext")
    } catch (_: AEADBadTagException) {
      // expected
    }
  }

  @Test
  fun httpDownloadAndDecryptEndToEndAndCleansTempFilesOnAllFailures() {
    val rootDir = tempFolder.newFolder("e2ee_e2e")
    val cacheDir = File(rootDir, "cache").apply { mkdirs() }
    val srcFile = File(rootDir, "source.json")
    val cipherHostedFile = File(rootDir, "hosted.enc")
    val plainPayload = deterministicBytes(210_000)
    srcFile.writeBytes(plainPayload)

    val encMeta = StreamingE2eeFileCrypto.encryptRegularFile(
      srcFile = srcFile,
      destCipherFile = cipherHostedFile,
      dekHex = sampleDekHex,
      fixedIvHexForTest = sampleIvHex
    )
    val hostedBytes = cipherHostedFile.readBytes()
    val tamperedBytes = hostedBytes.copyOf().also {
      it[it.lastIndex] = (it[it.lastIndex].toInt() xor 0x01).toByte()
    }
    val tamperedSha256 = StreamingE2eeFileCrypto.bytesToLowerHex(
      MessageDigest.getInstance("SHA-256").digest(tamperedBytes)
    )

    val server = object : NanoHTTPD("127.0.0.1", 0) {
      override fun serve(session: IHTTPSession): Response {
        return when (session.uri) {
          "/ok.enc" -> newFixedLengthResponse(
            Response.Status.OK,
            "application/octet-stream",
            ByteArrayInputStream(hostedBytes),
            hostedBytes.size.toLong()
          )
          "/tampered-tag.enc" -> newFixedLengthResponse(
            Response.Status.OK,
            "application/octet-stream",
            ByteArrayInputStream(tamperedBytes),
            tamperedBytes.size.toLong()
          )
          "/missing.enc" -> newFixedLengthResponse(
            Response.Status.NOT_FOUND,
            "text/plain",
            "Not Found"
          )
          else -> newFixedLengthResponse(Response.Status.INTERNAL_ERROR, "text/plain", "Err")
        }
      }
    }
    server.start(5_000, false)
    try {
      val baseUrl = "http://127.0.0.1:${server.listeningPort}"

      // Case 1: Happy path (also overwrites existing destination file atomically)
      val destOk = File(rootDir, "out/restored.json")
      destOk.parentFile?.mkdirs()
      destOk.writeText("old-stale-content")

      val dlRes = StreamingE2eeFileCrypto.httpDownloadAndDecryptToRegularFile(
        cacheDir = cacheDir,
        downloadUrl = "$baseUrl/ok.enc",
        destPlainFile = destOk,
        dekHex = sampleDekHex,
        ivHex = encMeta.ivHex,
        expectedSha256Hex = encMeta.sha256Hex
      )
      assertEquals(200, dlRes.status)
      assertEquals(plainPayload.size.toLong(), dlRes.plaintextByteLength)
      assertArrayEquals(plainPayload, destOk.readBytes())
      assertEquals("Cache dir must have zero residual temp files", 0, cacheDir.listFiles()?.size ?: 0)

      // Case 2: SHA-256 mismatch -> throws before decrypt, leaves existing dest untouched & cleans cache
      val wrongSha = "f".repeat(64)
      try {
        StreamingE2eeFileCrypto.httpDownloadAndDecryptToRegularFile(
          cacheDir = cacheDir,
          downloadUrl = "$baseUrl/ok.enc",
          destPlainFile = destOk,
          dekHex = sampleDekHex,
          ivHex = encMeta.ivHex,
          expectedSha256Hex = wrongSha
        )
        fail("Expected SHA-256 mismatch IOException")
      } catch (e: IOException) {
        assertTrue(e.message?.contains("Ciphertext SHA-256 mismatch") == true)
      }
      assertArrayEquals(plainPayload, destOk.readBytes())
      assertEquals(0, cacheDir.listFiles()?.size ?: 0)

      // Case 3: Tampered GCM Tag (even with matching SHA-256!) -> throws AEADBadTagException, never writes new dest
      val destTampered = File(rootDir, "out/should_not_exist.json")
      try {
        StreamingE2eeFileCrypto.httpDownloadAndDecryptToRegularFile(
          cacheDir = cacheDir,
          downloadUrl = "$baseUrl/tampered-tag.enc",
          destPlainFile = destTampered,
          dekHex = sampleDekHex,
          ivHex = encMeta.ivHex,
          expectedSha256Hex = tamperedSha256
        )
        fail("Expected AEADBadTagException")
      } catch (_: AEADBadTagException) {
        // expected
      }
      assertFalse("Tampered payload must never materialize at destPlainFile", destTampered.exists())
      assertEquals(0, cacheDir.listFiles()?.size ?: 0)

      // Case 4: HTTP 404 -> throws COS GET failed (404) & cleans cache
      try {
        StreamingE2eeFileCrypto.httpDownloadAndDecryptToRegularFile(
          cacheDir = cacheDir,
          downloadUrl = "$baseUrl/missing.enc",
          destPlainFile = destTampered,
          dekHex = sampleDekHex,
          ivHex = encMeta.ivHex,
          expectedSha256Hex = encMeta.sha256Hex
        )
        fail("Expected 404 IOException")
      } catch (e: IOException) {
        assertTrue(e.message?.contains("COS GET failed (404)") == true)
      }
      assertFalse(destTampered.exists())
      assertEquals(0, cacheDir.listFiles()?.size ?: 0)
    } finally {
      server.stop()
    }
  }
}
