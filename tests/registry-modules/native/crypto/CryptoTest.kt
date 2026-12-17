@file:OptIn(com.bakenative.BakeNativeTestingApi::class)

package bakenative.app.crypto

import com.bakenative.modules.BakeNativeModuleError
import com.bakenative.modules.invokeAsync
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Base64

/**
 * Crypto.kt's members as JS calls them (`invokeAsync`): RFC/NIST digest vectors, HMAC vectors,
 * CSPRNG randomBytes bounds and encodings, and fail-closed E_ARGUMENT validation.
 */
class CryptoTest {
    private val m = CryptoModule()

    private fun code(block: () -> Unit): String =
        assertThrows(BakeNativeModuleError::class.java) { block() }.code

    @Test fun digestKnownVectorsHexAndBase64() {
        val cases = listOf(
            listOf("SHA-256", "", null) to "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
            listOf("SHA-256", "", "base64") to "47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=",
            listOf("SHA-256", "abc", "hex") to "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
            listOf("SHA-256", "abc", "base64") to "ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0=",
            listOf("SHA-384", "abc", null) to "cb00753f45a35e8bb5a03d699ac65007272c32ab0eded1631a8b605a43ff5bed8086072ba1e7cc2358baeca134c825a7",
            listOf("SHA-384", "abc", "base64") to "ywB1P0WjXou1oD1pmsZQBycsMqsO3tFjGotgWkP/W+2AhgcroefMI1i67KE0yCWn",
            listOf("SHA-512", "abc", null) to "ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f",
            listOf("SHA-512", "abc", "base64") to "3a81oZNherrMQXNJriBBMRLm+k6JqX6iCp7u5ktV05ohkpkqJ0/BqDa6PCOj/uu9RU1EI2Q86A4qmslPpUyknw==",
            listOf("SHA-1", "abc", null) to "a9993e364706816aba3e25717850c26c9cd0d89d",
            listOf("SHA-1", "abc", "base64") to "qZk+NkcGgWq6PiVxeFDCbJzQ2J0=",
            listOf("MD5", "", null) to "d41d8cd98f00b204e9800998ecf8427e",
            listOf("MD5", "abc", null) to "900150983cd24fb0d6963f7d28e17f72",
            listOf("MD5", "abc", "base64") to "kAFQmDzST7DWlj99KOF/cg==",
        )
        for ((args, expected) in cases) {
            val actual = if (args[2] == null) {
                m.invokeAsync("digestString", args[0], args[1])
            } else {
                m.invokeAsync("digestString", args[0], args[1], args[2])
            }
            assertEquals("digestString($args)", expected, actual)
        }
    }

    @Test fun hmacKnownVectorsHexAndBase64() {
        val msg = "The quick brown fox jumps over the lazy dog"
        val cases = listOf(
            Triple("SHA-256", null, "f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8"),
            Triple("SHA-256", "base64", "97yD9DBThCSxMpjmqm+xQ+9NWaFJRhdZl0edvC0aPNg="),
            Triple("SHA-384", null, "d7f4727e2c0b39ae0f1e40cc96f60242d5b7801841cea6fc592c5d3e1ae50700582a96cf35e1e554995fe4e03381c237"),
            Triple("SHA-384", "base64", "1/RyfiwLOa4PHkDMlvYCQtW3gBhBzqb8WSxdPhrlBwBYKpbPNeHlVJlf5OAzgcI3"),
            Triple("SHA-512", null, "b42af09057bac1e2d41708e48a902e09b5ff7f12ab428a4fe86653c73dd248fb82f948a549f7b791a5b41915ee4d1ec3935357e4e2317250d0372afa2ebeeb3a"),
            Triple("SHA-512", "base64", "tCrwkFe6weLUFwjkipAuCbX/fxKrQopP6GZTxz3SSPuC+UilSfe3kaW0GRXuTR7Dk1NX5OIxclDQNyr6Lr7rOg=="),
            Triple("SHA-1", null, "de7c9b85b8b78aa6bc8a7a36f70a90701c9db4d9"),
            Triple("MD5", null, "80070713463e7749b90c2dc24911e275"),
        )
        for ((alg, enc, expected) in cases) {
            val opts = buildMap<String, Any?> {
                put("algorithm", alg)
                put("key", "key")
                put("data", msg)
                if (enc != null) put("encoding", enc)
            }
            assertEquals("HMAC-$alg ($enc)", expected, m.invokeAsync("hmac", opts))
        }
    }

    @Test fun randomBytesLengthsEncodingsAndUniqueness() {
        val hex1 = m.invokeAsync("randomBytes", 1) as String
        assertEquals(2, hex1.length)
        assertTrue(hex1.matches(Regex("^[0-9a-f]{2}$")))

        val hex32A = m.invokeAsync("randomBytes", 32, "hex") as String
        val hex32B = m.invokeAsync("randomBytes", 32, "hex") as String
        assertEquals(64, hex32A.length)
        assertEquals(64, hex32B.length)
        assertNotEquals(hex32A, hex32B)

        val b64 = m.invokeAsync("randomBytes", 16, "base64") as String
        assertEquals(16, Base64.getDecoder().decode(b64).size)
    }

    @Test fun badArgumentsFailClosed() {
        assertEquals(
            "E_ARGUMENT",
            code { m.invokeAsync("hmac", mapOf("algorithm" to "SHA-256", "key" to "", "data" to "hello")) },
        )
        for (bad in listOf(0, -1, -64, 1_048_577, 1.5)) {
            assertEquals("E_ARGUMENT", code { m.invokeAsync("randomBytes", bad) })
        }
        assertEquals("E_ARGUMENT", code { m.invokeAsync("digestString", "SHA-999", "abc") })
        assertEquals("E_ARGUMENT", code { m.invokeAsync("digestString", "SHA-256", "abc", "utf8") })
        assertEquals("E_ARGUMENT", code { m.invokeAsync("digestString", "SHA-256") })
    }
}
