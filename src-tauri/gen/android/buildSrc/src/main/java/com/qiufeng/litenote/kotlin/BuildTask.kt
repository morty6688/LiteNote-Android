import java.io.File
import org.gradle.api.DefaultTask
import org.gradle.api.GradleException
import org.gradle.api.logging.LogLevel
import org.gradle.api.tasks.Input
import org.gradle.api.tasks.TaskAction

open class BuildTask : DefaultTask() {
    @Input
    var rootDirRel: String? = null

    @Input
    var target: String? = null

    @Input
    var release: Boolean? = null

    @TaskAction
    fun assemble() {
        val rootDirRel = rootDirRel ?: throw GradleException("rootDirRel is not set")
        val target = target ?: throw GradleException("target is not set")
        val release = release ?: throw GradleException("release is not set")
        val appRoot = File(project.projectDir, rootDirRel).canonicalFile.parentFile
        val tauriCli = appRoot.resolve("node_modules/@tauri-apps/cli/tauri.js")
        if (!tauriCli.isFile) {
            throw GradleException("Tauri CLI is missing. Run pnpm install --frozen-lockfile in $appRoot.")
        }

        project.exec {
            workingDir(appRoot)
            executable("node")
            args(tauriCli.absolutePath, "android", "android-studio-script")
            if (project.logger.isEnabled(LogLevel.DEBUG)) {
                args("-vv")
            } else if (project.logger.isEnabled(LogLevel.INFO)) {
                args("-v")
            }
            if (release) {
                args("--release")
            }
            args("--target", target)
        }.assertNormalExitValue()
    }
}
