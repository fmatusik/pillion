// Pure Kotlin: no Android dependency is allowed here, so everything runs in plain JVM tests.
plugins {
    id("org.jetbrains.kotlin.jvm")
}

kotlin {
    compilerOptions {
        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
    }
}

java {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
}

dependencies {
    // Only the parser is used, so no compiler plugin is needed.
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.9.0")
    testImplementation(kotlin("test-junit"))
}

tasks.test {
    val contracts = rootDir.resolve("../contracts")
    inputs.dir(contracts)
    systemProperty("contracts", contracts.path)
}
