package com.bakenative

import com.sun.management.ThreadMXBean
import java.lang.management.ManagementFactory

/**
 * The byte counter for tests that expect an exact number of bytes. With the C2 compiler the same code can count
 * differently in two runs, so such a test is named `*AllocationTest`: Gradle's `testDebugAllocation` runs it without C2.
 */
internal fun allocationCounter(): ThreadMXBean {
    check("-XX:TieredStopAtLevel=1" in ManagementFactory.getRuntimeMXBean().inputArguments) {
        "This test counts bytes and needs a JVM without C2: ./gradlew :bakenative:testDebugAllocation"
    }
    return ManagementFactory.getThreadMXBean() as ThreadMXBean
}
