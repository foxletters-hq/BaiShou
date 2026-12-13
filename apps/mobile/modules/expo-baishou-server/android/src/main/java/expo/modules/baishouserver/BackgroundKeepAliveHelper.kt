package expo.modules.baishouserver

import android.app.Activity
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.core.app.NotificationManagerCompat

/**
 * Android 后台保活状态探测与厂商后台启动管理跳转助手。
 *
 * 荣耀 MagicOS / 华为 EMUI 等国产 ROM 默认对三方应用启用「应用启动管理 → 自动管理」，
 * 仅靠标准前台服务仍可能在切后台数秒后被冻结或断网；需同时提供电池优化白名单与厂商启动管理直达入口。
 */
object BackgroundKeepAliveHelper {

    /** honor | huawei | xiaomi | oppo | vivo | samsung | generic */
    fun getOemKey(): String {
        val manufacturer = Build.MANUFACTURER.orEmpty().lowercase()
        val brand = Build.BRAND.orEmpty().lowercase()
        val combined = "$manufacturer $brand"
        return when {
            combined.contains("honor") -> "honor"
            combined.contains("huawei") -> "huawei"
            combined.contains("xiaomi") ||
                combined.contains("redmi") ||
                combined.contains("poco") -> "xiaomi"
            combined.contains("oppo") ||
                combined.contains("realme") ||
                combined.contains("oneplus") -> "oppo"
            combined.contains("vivo") || combined.contains("iqoo") -> "vivo"
            combined.contains("samsung") -> "samsung"
            else -> "generic"
        }
    }

    fun isIgnoringBatteryOptimizations(context: Context): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true
        val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return false
        return runCatching { pm.isIgnoringBatteryOptimizations(context.packageName) }
            .getOrDefault(false)
    }

    fun areNotificationsEnabled(context: Context): Boolean {
        return runCatching { NotificationManagerCompat.from(context).areNotificationsEnabled() }
            .getOrDefault(true)
    }

    fun getStatus(context: Context): Map<String, Any> {
        return mapOf(
            "ignoringBatteryOptimizations" to isIgnoringBatteryOptimizations(context),
            "notificationsEnabled" to areNotificationsEnabled(context),
            "keepAliveActive" to AgentKeepAliveService.isActive(),
            "oemKey" to getOemKey(),
            "sdkInt" to Build.VERSION.SDK_INT
        )
    }

    fun requestIgnoreBatteryOptimizations(context: Context, activity: Activity? = null): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true
        if (isIgnoringBatteryOptimizations(context)) return true

        val launcher = activity ?: context
        val packageName = context.packageName
        val intents = listOf(
            Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
                data = Uri.parse("package:$packageName")
            },
            Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS),
            buildAppDetailsIntent(packageName)
        )
        return launchFirstAvailable(launcher, intents)
    }

    fun openOemBackgroundSettings(context: Context, activity: Activity? = null): Boolean {
        val launcher = activity ?: context
        val packageName = context.packageName
        val appLabel = runCatching {
            context.applicationInfo.loadLabel(context.packageManager).toString()
        }.getOrDefault("")

        val intents = mutableListOf<Intent>()
        when (getOemKey()) {
            "honor" -> addHonorIntents(intents)
            "huawei" -> addHuaweiIntents(intents)
            "xiaomi" -> addXiaomiIntents(intents, packageName, appLabel)
            "oppo" -> addOppoIntents(intents, packageName)
            "vivo" -> addVivoIntents(intents, packageName)
            "samsung" -> addSamsungIntents(intents)
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            intents.add(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
        }
        intents.add(buildAppDetailsIntent(packageName))
        return launchFirstAvailable(launcher, intents)
    }

    fun openAppNotificationSettings(context: Context, activity: Activity? = null): Boolean {
        val launcher = activity ?: context
        val packageName = context.packageName
        val intents = mutableListOf<Intent>()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            intents.add(
                Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                    putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
                }
            )
        }
        intents.add(buildAppDetailsIntent(packageName))
        return launchFirstAvailable(launcher, intents)
    }

    private fun addHonorIntents(intents: MutableList<Intent>) {
        val targets = listOf(
            // MagicOS 6 / 7 / 8 / 9 / 10：应用启动管理
            "com.hihonor.systemmanager" to
                "com.hihonor.systemmanager.startupmgr.ui.StartupNormalAppListActivity",
            "com.hihonor.systemmanager" to
                "com.hihonor.systemmanager.appcontrol.activity.StartupAppControlActivity",
            "com.hihonor.systemmanager" to
                "com.hihonor.systemmanager.optimize.bootstart.BootStartActivity",
            "com.hihonor.systemmanager" to
                "com.hihonor.systemmanager.optimize.process.ProtectActivity",
            "com.hihonor.systemmanager" to
                "com.hihonor.systemmanager.power.ui.HwPowerManagerActivity",
            // 旧款荣耀 / MagicUI 沿用华为手机管家包名
            "com.huawei.systemmanager" to
                "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity",
            "com.huawei.systemmanager" to
                "com.huawei.systemmanager.appcontrol.activity.StartupAppControlActivity",
            "com.huawei.systemmanager" to
                "com.huawei.systemmanager.optimize.process.ProtectActivity"
        )
        addComponentIntents(intents, targets)
    }

    private fun addHuaweiIntents(intents: MutableList<Intent>) {
        val targets = listOf(
            "com.huawei.systemmanager" to
                "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity",
            "com.huawei.systemmanager" to
                "com.huawei.systemmanager.appcontrol.activity.StartupAppControlActivity",
            "com.huawei.systemmanager" to
                "com.huawei.systemmanager.optimize.bootstart.BootStartActivity",
            "com.huawei.systemmanager" to
                "com.huawei.systemmanager.optimize.process.ProtectActivity"
        )
        addComponentIntents(intents, targets)
    }

    private fun addXiaomiIntents(
        intents: MutableList<Intent>,
        packageName: String,
        appLabel: String
    ) {
        intents.add(
            Intent().apply {
                component = ComponentName(
                    "com.miui.powerkeeper",
                    "com.miui.powerkeeper.ui.HiddenAppsConfigActivity"
                )
                putExtra("package_name", packageName)
                if (appLabel.isNotBlank()) {
                    putExtra("package_label", appLabel)
                }
            }
        )
        addComponentIntents(
            intents,
            listOf(
                "com.miui.securitycenter" to
                    "com.miui.permcenter.autostart.AutoStartManagementActivity",
                "com.miui.powerkeeper" to
                    "com.miui.powerkeeper.ui.HiddenAppsContainerManagementActivity"
            )
        )
    }

    private fun addOppoIntents(intents: MutableList<Intent>, packageName: String) {
        val targets = listOf(
            "com.oplus.battery" to "com.oplus.powermanager.fuelgaue.PowerUsageModelActivity",
            "com.coloros.oppoguardelf" to
                "com.coloros.powermanager.fuelgaue.PowerUsageModelActivity",
            "com.oplus.safecenter" to "com.oplus.safecenter.startupapp.StartupAppListActivity",
            "com.coloros.safecenter" to "com.coloros.safecenter.startupapp.StartupAppListActivity",
            "com.coloros.safecenter" to
                "com.coloros.safecenter.permission.startup.StartupAppListActivity"
        )
        for ((pkg, cls) in targets) {
            intents.add(
                Intent().apply {
                    component = ComponentName(pkg, cls)
                    putExtra("packageName", packageName)
                    putExtra("extra_pkgname", packageName)
                }
            )
        }
    }

    private fun addVivoIntents(intents: MutableList<Intent>, packageName: String) {
        val targets = listOf(
            "com.iqoo.powersaving" to "com.iqoo.powersaving.PowerSavingManagerActivity",
            "com.vivo.abe" to
                "com.vivo.applicationbehaviorengine.ui.ExcessivePowerManagerActivity",
            "com.vivo.permissionmanager" to
                "com.vivo.permissionmanager.activity.BgStartUpManagerActivity"
        )
        for ((pkg, cls) in targets) {
            intents.add(
                Intent().apply {
                    component = ComponentName(pkg, cls)
                    putExtra("packagename", packageName)
                }
            )
        }
    }

    private fun addSamsungIntents(intents: MutableList<Intent>) {
        addComponentIntents(
            intents,
            listOf(
                "com.samsung.android.lool" to
                    "com.samsung.android.sm.battery.ui.BatteryActivity",
                "com.samsung.android.lool" to
                    "com.samsung.android.sm.ui.battery.BatteryActivity"
            )
        )
    }

    private fun addComponentIntents(intents: MutableList<Intent>, targets: List<Pair<String, String>>) {
        for ((pkg, cls) in targets) {
            intents.add(Intent().apply { component = ComponentName(pkg, cls) })
        }
    }

    private fun buildAppDetailsIntent(packageName: String): Intent {
        return Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
            data = Uri.fromParts("package", packageName, null)
        }
    }

    private fun launchFirstAvailable(context: Context, intents: List<Intent>): Boolean {
        for (intent in intents) {
            if (tryStart(context, intent)) return true
        }
        return false
    }

    private fun tryStart(context: Context, intent: Intent): Boolean {
        if (context !is Activity || intent.flags and Intent.FLAG_ACTIVITY_NEW_TASK == 0) {
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        return try {
            context.startActivity(intent)
            true
        } catch (_: Throwable) {
            false
        }
    }
}
