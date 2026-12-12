plugins {
    alias(libs.plugins.android.application) apply false
    alias(libs.plugins.android.library) apply false
    alias(libs.plugins.kotlin.android) apply false
}

subprojects {
    configurations.configureEach {
        resolutionStrategy.eachDependency {
            when (requested.group) {
                "androidx.activity" -> useVersion("1.9.1")
                "androidx.lifecycle" -> useVersion("2.8.4")
                "androidx.compose.material" -> useVersion("1.6.0")
            }
        }
    }
}
