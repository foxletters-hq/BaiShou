package expo.modules.baishouserver

import android.app.ActivityManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import java.util.Collections
import java.util.concurrent.atomic.AtomicBoolean

/**
 * 保持 AI 思考与流式长连接在后台不被系统冻结的前台服务。
 *
 * 针对 Android 12–16 及各厂商后台冻结机制做了以下设计：
 * 1. 前台聊天期间仅登记活跃会话租约、不弹出常驻通知；仅在应用切到后台且仍有活跃输出时，
 *    于宿主 Activity onPause 阶段同步拉起前台服务并展示通知，回到前台立即撤下通知；
 * 2. 后台保活通知启用 FOREGROUND_SERVICE_IMMEDIATE + 静默常驻，避免 10 秒延迟导致切后台即被冻结；
 * 3. 同时持有 PARTIAL_WAKE_LOCK 与低延迟 WifiLock，防止息屏/后台 Wi-Fi 休眠切断 SSE 长连接；
 * 4. 已处于前台运行态时的续期/心跳走进程内刷新，不再在后台重复调 startForegroundService；
 * 5. 处理 stop 早于 onStartCommand 的竞态与 Android 15+ dataSync FGS onTimeout 回调，避免系统崩溃。
 */
class AgentKeepAliveService : Service() {

    companion object {
        const val CHANNEL_ID = "agent_stream_keepalive"
        const val NOTIFICATION_ID = 20261103
        private const val DEFAULT_AUTO_STOP_TIMEOUT_MS = 10 * 60 * 1000L // 10 分钟无活动超时防泄漏
        private const val WAKE_LOCK_TAG = "BaiShou:AgentKeepAliveWakeLock"
        private const val WIFI_LOCK_TAG = "BaiShou:AgentKeepAliveWifiLock"

        private const val ACTION_START = "expo.modules.baishouserver.action.START_KEEP_ALIVE"
        private const val ACTION_STOP = "expo.modules.baishouserver.action.STOP_KEEP_ALIVE"

        private const val EXTRA_SESSION_ID = "extra_session_id"
        private const val EXTRA_TITLE = "extra_title"
        private const val EXTRA_CONTENT = "extra_content"

        private const val DEFAULT_TITLE = "白守正在生成回复..."
        private const val DEFAULT_CONTENT = "后台运行中，可返回应用查看思考与回复"

        private val activeSessions = Collections.synchronizedSet(mutableSetOf<String>())
        private val isServiceRunning = AtomicBoolean(false)
        private val isForegroundStarted = AtomicBoolean(false)
        private val startPending = AtomicBoolean(false)
        private val isAppInForeground = AtomicBoolean(true)
        private val lifecycleObserved = AtomicBoolean(false)

        @Volatile
        private var pendingTitle: String = DEFAULT_TITLE

        @Volatile
        private var pendingContent: String = DEFAULT_CONTENT

        @Volatile
        private var activeInstance: AgentKeepAliveService? = null

        private fun isEffectiveForeground(): Boolean {
            if (lifecycleObserved.get()) {
                return isAppInForeground.get()
            }
            return runCatching {
                val info = ActivityManager.RunningAppProcessInfo()
                ActivityManager.getMyMemoryState(info)
                info.importance == ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND
            }.getOrDefault(true)
        }

        private fun startServiceForBackground(
            context: Context,
            sessionId: String?,
            title: String,
            content: String
        ): Boolean {
            val sId = sessionId?.trim().takeUnless { it.isNullOrEmpty() } ?: "default_session"

            // 服务已在前台运行：直接在进程内续期与刷新锁，避免后台重复调 startForegroundService
            val runningInstance = activeInstance
            if (runningInstance != null && isServiceRunning.get() && isForegroundStarted.get()) {
                runningInstance.postRefreshInProcess(title, content)
                return true
            }

            val appContext = context.applicationContext
            val intent = Intent(appContext, AgentKeepAliveService::class.java).apply {
                action = ACTION_START
                putExtra(EXTRA_SESSION_ID, sId)
                if (title.isNotBlank()) putExtra(EXTRA_TITLE, title)
                if (content.isNotBlank()) putExtra(EXTRA_CONTENT, content)
            }

            startPending.set(true)
            return try {
                ContextCompat.startForegroundService(appContext, intent)
                true
            } catch (e: Throwable) {
                startPending.set(false)
                // 服务已运行但尚未完成前景态切换时回退普通 startService
                if (isServiceRunning.get()) {
                    runCatching { appContext.startService(intent) }.isSuccess
                } else {
                    android.util.Log.w(
                        "AgentKeepAliveService",
                        "Failed to startForegroundService: ${e.message}"
                    )
                    false
                }
            }
        }

        private fun stopServiceOnly(context: Context?): Boolean {
            // 已处于前台态：直接在进程内停止，彻底避免 Android 12+ 后台 startService 限制
            val runningInstance = activeInstance
            if (runningInstance != null && isForegroundStarted.get()) {
                runningInstance.postStopIfShouldNotRun()
                return true
            }

            // 未运行且无待处理启动：直接返回
            if (!isServiceRunning.get() && !startPending.get()) {
                return true
            }

            // 若 startForegroundService 正在派发队列中，交由 onStartCommand 先升前台再立即自停，
            // 避免抢发普通 startService(ACTION_STOP) 触发 ForegroundServiceDidNotStartInTimeException。
            if (startPending.get() && !isServiceRunning.get()) {
                return true
            }

            val appContext = context?.applicationContext ?: return false
            val intent = Intent(appContext, AgentKeepAliveService::class.java).apply {
                action = ACTION_STOP
            }
            return try {
                appContext.startService(intent)
                true
            } catch (e: Throwable) {
                android.util.Log.w("AgentKeepAliveService", "Failed to send stop intent: ${e.message}")
                runCatching { appContext.stopService(Intent(appContext, AgentKeepAliveService::class.java)) }.isSuccess
            }
        }

        /** 宿主 Activity 回到前台：立即撤下保活通知，同时保留活跃输出租约以备再次切后台 */
        fun onAppForegrounded(context: Context?) {
            lifecycleObserved.set(true)
            isAppInForeground.set(true)
            stopServiceOnly(context)
        }

        /** 宿主 Activity 正在退到后台（onHostPause）：若有活跃输出，同步拉起前台保活服务与通知 */
        fun onAppBackgrounded(context: Context) {
            lifecycleObserved.set(true)
            isAppInForeground.set(false)
            if (activeSessions.isEmpty()) {
                return
            }
            val firstSession = synchronized(activeSessions) { activeSessions.firstOrNull() }
            startServiceForBackground(context, firstSession, pendingTitle, pendingContent)
        }

        fun start(
            context: Context,
            sessionId: String? = null,
            title: String? = null,
            content: String? = null
        ): Boolean {
            val sId = sessionId?.trim().takeUnless { it.isNullOrEmpty() } ?: "default_session"
            activeSessions.add(sId)
            if (!title.isNullOrBlank()) pendingTitle = title
            if (!content.isNullOrBlank()) pendingContent = content

            // 前台聊天期间不显示常驻通知，仅保留会话租约，等退到后台时再同步启动前台服务
            if (isEffectiveForeground()) {
                if (isServiceRunning.get() || startPending.get()) {
                    stopServiceOnly(context)
                }
                return true
            }

            return startServiceForBackground(context, sId, pendingTitle, pendingContent)
        }

        /**
         * 在流式回复持续收到分片或执行多步工具调用时刷新超时与锁租期，
         * 避免长耗时推理在 10 分钟后被误停，同时不在后台重新触发 startForegroundService。
         */
        fun touch(sessionId: String? = null): Boolean {
            val sId = sessionId?.trim()
            if (!sId.isNullOrEmpty() && !activeSessions.contains(sId)) {
                return false
            }
            if (activeSessions.isEmpty()) {
                return false
            }
            if (isEffectiveForeground() && !isServiceRunning.get()) {
                return true
            }
            val runningInstance = activeInstance ?: return false
            if (!isServiceRunning.get()) {
                return false
            }
            runningInstance.postRefreshInProcess(null, null)
            return true
        }

        fun stop(context: Context, sessionId: String? = null): Boolean {
            val sId = sessionId?.trim()
            if (!sId.isNullOrEmpty()) {
                activeSessions.remove(sId)
            } else {
                activeSessions.clear()
            }

            // 仍有其他会话在流式中，则不关闭前台服务
            if (activeSessions.isNotEmpty()) {
                return true
            }

            return stopServiceOnly(context)
        }

        fun isActive(): Boolean {
            return isServiceRunning.get() && activeSessions.isNotEmpty()
        }
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private var wakeLock: PowerManager.WakeLock? = null
    private var wifiLock: WifiManager.WifiLock? = null
    private var lastNotificationTitle: String = DEFAULT_TITLE
    private var lastNotificationContent: String = DEFAULT_CONTENT

    private val autoStopRunnable = Runnable {
        android.util.Log.i(
            "AgentKeepAliveService",
            "Auto stopping keep-alive service due to inactivity timeout"
        )
        activeSessions.clear()
        stopForegroundAndSelf()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        ensureNotificationChannel()
        activeInstance = this
        isServiceRunning.set(true)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        startPending.set(false)
        val action = intent?.action
        val title = intent?.getStringExtra(EXTRA_TITLE)?.takeIf { it.isNotBlank() } ?: lastNotificationTitle
        val content = intent?.getStringExtra(EXTRA_CONTENT)?.takeIf { it.isNotBlank() } ?: lastNotificationContent

        // 若因 startForegroundService 启动，必须先完成 startForeground 再停止，避免系统抛出超时异常
        if (!isForegroundStarted.get()) {
            promoteToForeground(title, content)
        } else if (action != ACTION_STOP) {
            updateNotificationIfChanged(title, content)
        }

        if (action == ACTION_STOP || activeSessions.isEmpty() || isEffectiveForeground()) {
            stopForegroundAndSelf()
            return START_NOT_STICKY
        }

        resetTimeoutTimer()
        acquireOrRefreshWakeLock()
        acquireOrRefreshWifiLock()

        return START_NOT_STICKY
    }

    /** Android 15+ (API 35) dataSync 前台服务系统配额到期回调：优雅释放并停止，防止 RemoteServiceException */
    override fun onTimeout(startId: Int, fgsType: Int) {
        android.util.Log.w(
            "AgentKeepAliveService",
            "Foreground service timeout reached (startId=$startId, fgsType=$fgsType); stopping gracefully"
        )
        activeSessions.clear()
        stopForegroundAndSelf()
    }

    private fun postRefreshInProcess(title: String?, content: String?) {
        mainHandler.post {
            if (!isServiceRunning.get()) return@post
            if (activeSessions.isEmpty() || isEffectiveForeground()) {
                stopForegroundAndSelf()
                return@post
            }
            resetTimeoutTimer()
            acquireOrRefreshWakeLock()
            acquireOrRefreshWifiLock()
            val nextTitle = title?.takeIf { it.isNotBlank() } ?: lastNotificationTitle
            val nextContent = content?.takeIf { it.isNotBlank() } ?: lastNotificationContent
            updateNotificationIfChanged(nextTitle, nextContent)
        }
    }

    private fun postStopIfShouldNotRun() {
        mainHandler.post {
            if (activeSessions.isEmpty() || isEffectiveForeground()) {
                stopForegroundAndSelf()
            }
        }
    }

    private fun promoteToForeground(title: String, content: String) {
        lastNotificationTitle = title
        lastNotificationContent = content
        val notification = buildNotification(title, content)
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ServiceCompat.startForeground(
                    this,
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
                )
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
            isForegroundStarted.set(true)
        } catch (e: Throwable) {
            android.util.Log.e("AgentKeepAliveService", "startForeground failed: ${e.message}", e)
        }
    }

    private fun updateNotificationIfChanged(title: String, content: String) {
        if (title == lastNotificationTitle && content == lastNotificationContent) {
            return
        }
        lastNotificationTitle = title
        lastNotificationContent = content
        runCatching {
            val manager = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
            manager?.notify(NOTIFICATION_ID, buildNotification(title, content))
        }
    }

    @Synchronized
    private fun acquireOrRefreshWakeLock() {
        try {
            val powerManager = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
            val lock = wakeLock ?: powerManager.newWakeLock(
                PowerManager.PARTIAL_WAKE_LOCK,
                WAKE_LOCK_TAG
            ).apply {
                setReferenceCounted(false)
                wakeLock = this
            }
            lock.acquire(DEFAULT_AUTO_STOP_TIMEOUT_MS)
        } catch (e: Throwable) {
            android.util.Log.w("AgentKeepAliveService", "Failed to acquire WakeLock: ${e.message}")
        }
    }

    @Synchronized
    private fun releaseWakeLockQuietly() {
        try {
            val lock = wakeLock
            wakeLock = null
            if (lock != null && lock.isHeld) {
                lock.release()
            }
        } catch (e: Throwable) {
            android.util.Log.w("AgentKeepAliveService", "Failed to release WakeLock: ${e.message}")
        }
    }

    @Synchronized
    private fun acquireOrRefreshWifiLock() {
        try {
            val wifiManager = applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
                ?: return
            val lock = wifiLock ?: run {
                val lockMode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    WifiManager.WIFI_MODE_FULL_LOW_LATENCY
                } else {
                    @Suppress("DEPRECATION")
                    WifiManager.WIFI_MODE_FULL_HIGH_PERF
                }
                wifiManager.createWifiLock(lockMode, WIFI_LOCK_TAG).apply {
                    setReferenceCounted(false)
                    wifiLock = this
                }
            }
            if (!lock.isHeld) {
                lock.acquire()
            }
        } catch (e: Throwable) {
            android.util.Log.w("AgentKeepAliveService", "Failed to acquire WifiLock: ${e.message}")
        }
    }

    @Synchronized
    private fun releaseWifiLockQuietly() {
        try {
            val lock = wifiLock
            wifiLock = null
            if (lock != null && lock.isHeld) {
                lock.release()
            }
        } catch (e: Throwable) {
            android.util.Log.w("AgentKeepAliveService", "Failed to release WifiLock: ${e.message}")
        }
    }

    private fun stopForegroundAndSelf() {
        mainHandler.removeCallbacks(autoStopRunnable)
        releaseWakeLockQuietly()
        releaseWifiLockQuietly()
        isServiceRunning.set(false)
        isForegroundStarted.set(false)
        startPending.set(false)
        if (activeInstance === this) {
            activeInstance = null
        }
        try {
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        } catch (_: Throwable) {
            // ignore
        }
        stopSelf()
    }

    private fun resetTimeoutTimer() {
        mainHandler.removeCallbacks(autoStopRunnable)
        mainHandler.postDelayed(autoStopRunnable, DEFAULT_AUTO_STOP_TIMEOUT_MS)
    }

    private fun ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val manager = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
            if (manager.getNotificationChannel(CHANNEL_ID) == null) {
                val channel = NotificationChannel(
                    CHANNEL_ID,
                    "AI 思考与生成",
                    NotificationManager.IMPORTANCE_LOW
                ).apply {
                    description = "保持模型在后台持续思考生成，防止系统网络与进程挂起"
                    setShowBadge(false)
                    setSound(null, null)
                    enableVibration(false)
                }
                manager.createNotificationChannel(channel)
            }
        }
    }

    private fun buildNotification(title: String, content: String): Notification {
        val smallIconRes = resolveSmallIcon()

        val launchIntent = packageManager.getLaunchIntentForPackage(packageName)?.apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }

        val pendingIntent = if (launchIntent != null) {
            val pFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            } else {
                PendingIntent.FLAG_UPDATE_CURRENT
            }
            PendingIntent.getActivity(this, 0, launchIntent, pFlags)
        } else {
            null
        }

        val builder = NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle(title)
            .setContentText(content)
            .setSmallIcon(smallIconRes)
            .setOngoing(true)
            .setAutoCancel(false)
            .setSilent(true)
            .setOnlyAlertOnce(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)

        if (pendingIntent != null) {
            builder.setContentIntent(pendingIntent)
        }

        return builder.build()
    }

    private fun resolveSmallIcon(): Int {
        val iconRes = resources.getIdentifier("notification_icon", "drawable", packageName)
        if (iconRes != 0) return iconRes
        return applicationInfo.icon
    }

    override fun onDestroy() {
        mainHandler.removeCallbacks(autoStopRunnable)
        releaseWakeLockQuietly()
        releaseWifiLockQuietly()
        isServiceRunning.set(false)
        isForegroundStarted.set(false)
        startPending.set(false)
        if (activeInstance === this) {
            activeInstance = null
        }
        // 回到前台撤下通知时需保留 activeSessions，便于流式未结束前再次切后台重新拉起保活
        if (!isEffectiveForeground()) {
            activeSessions.clear()
        }
        super.onDestroy()
    }
}
