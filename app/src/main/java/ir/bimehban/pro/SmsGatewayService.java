package ir.bimehban.pro;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.telephony.SmsManager;
import android.telephony.TelephonyManager;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class SmsGatewayService extends Service {
    private static final String CHANNEL = "bb_sms_gateway";
    private static final int NOTIFICATION_ID = 6407;
    private static final String API = "https://bnlpryssgzftxulvjqvq.supabase.co/functions/v1/customer-feedback";
    private static final String API_KEY = "sb_publishable_c3favvhNH30QYKZByjZL4A_kv4RoWYA";
    private static final long POLL_MS = 15000L;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private boolean polling = false;
    private final Runnable pollRunnable = this::poll;

    @Override public void onCreate() {
        super.onCreate();
        createChannel();
        Notification notification = notification("درگاه پیامک فعال است؛ در حال بررسی اتصال");
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING);
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        handler.removeCallbacks(pollRunnable);
        handler.postDelayed(pollRunnable, 1200L);
        return START_STICKY;
    }

    @Override public IBinder onBind(Intent intent) { return null; }

    private void poll() {
        if (polling) {
            handler.postDelayed(pollRunnable, POLL_MS);
            return;
        }
        final String token = SmsGatewaySecureStore.read(this);
        if (token.isEmpty()) {
            updateNotification("درگاه جفت نشده است");
            stopSelf();
            return;
        }
        if (checkSelfPermission(android.Manifest.permission.SEND_SMS) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            updateNotification("مجوز ارسال پیامک لازم است");
            handler.postDelayed(pollRunnable, POLL_MS);
            return;
        }
        final String network = isInternetOnline() ? "online" : "offline";
        final String sim = isSimReady() ? "ready" : "absent";
        polling = true;
        worker.execute(() -> {
            JSONObject result = null;
            try {
                JSONObject body = new JSONObject();
                body.put("action", "gateway_claim");
                body.put("deviceLabel", Build.MANUFACTURER + " " + Build.MODEL);
                body.put("networkState", network);
                body.put("simState", sim);
                body.put("smsPermission", true);
                body.put("limit", 3);
                result = post(token, body);
            } catch (Exception error) {
                String message = error.getMessage() == null ? "" : error.getMessage();
                if (message.contains("gateway_http_401")) {
                    SmsGatewaySecureStore.clear(this);
                    result = new JSONObject();
                    try { result.put("revoked", true); } catch (Exception ignored) {}
                }
            }
            final JSONObject response = result;
            handler.post(() -> {
                polling = false;
                if (response == null) {
                    updateNotification("اتصال اینترنت درگاه برقرار نیست");
                } else if (response.optBoolean("revoked", false)) {
                    updateNotification("اتصال این درگاه از برنامه لغو شده است");
                    stopSelf();
                    return;
                } else if (response.optBoolean("blocked", false)) {
                    updateNotification("سیم‌کارت یا اینترنت آماده نیست؛ پیامک‌ها در صف می‌مانند");
                } else {
                    JSONArray jobs = response.optJSONArray("jobs");
                    int count = jobs == null ? 0 : jobs.length();
                    updateNotification(count > 0 ? "در حال ارسال " + count + " پیامک صف‌شده" : "درگاه آماده است؛ پیامکی در صف نیست");
                    if (jobs != null) {
                        for (int i = 0; i < jobs.length(); i++) {
                            JSONObject job = jobs.optJSONObject(i);
                            if (job != null) sendJob(job);
                        }
                    }
                }
                handler.postDelayed(pollRunnable, POLL_MS);
            });
        });
    }

    private void sendJob(JSONObject job) {
        String jobId = job.optString("id", "");
        String claimToken = job.optString("claimToken", "");
        String destination = job.optString("phone", "");
        String message = job.optString("message", "");
        if (jobId.isEmpty() || claimToken.isEmpty() || destination.isEmpty() || message.isEmpty()) {
            acknowledge(jobId, claimToken, false, "invalid_gateway_job");
            return;
        }
        try {
            SmsManager manager = SmsManager.getDefault();
            ArrayList<String> parts = manager.divideMessage(message);
            if (parts == null || parts.isEmpty()) throw new IllegalArgumentException("empty_sms");
            ArrayList<PendingIntent> sentIntents = new ArrayList<>();
            int partCount = parts.size();
            for (int i = 0; i < partCount; i++) {
                Intent sent = new Intent(this, SmsSentReceiver.class);
                sent.setAction("ir.bimehban.pro.SMS_SENT." + jobId + "." + i);
                sent.putExtra("jobId", jobId);
                sent.putExtra("claimToken", claimToken);
                sent.putExtra("partIndex", i);
                sent.putExtra("partCount", partCount);
                int requestCode = (jobId + ":" + i).hashCode() & 0x7fffffff;
                sentIntents.add(PendingIntent.getBroadcast(this, requestCode, sent,
                        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
            }
            if (partCount == 1) {
                manager.sendTextMessage(destination, null, message, sentIntents.get(0), null);
            } else {
                manager.sendMultipartTextMessage(destination, null, parts, sentIntents, null);
            }
        } catch (Exception error) {
            acknowledge(jobId, claimToken, false, error.getClass().getSimpleName());
        }
    }

    static void onSmsPartResult(Context context, Intent intent, int resultCode) {
        String jobId = intent.getStringExtra("jobId");
        String claimToken = intent.getStringExtra("claimToken");
        int index = intent.getIntExtra("partIndex", 0);
        int count = Math.max(1, Math.min(40, intent.getIntExtra("partCount", 1)));
        if (jobId == null || claimToken == null) return;
        String key = "parts_" + jobId;
        String failKey = "fail_" + jobId;
        android.content.SharedPreferences prefs = context.getSharedPreferences("bb_sms_gateway_parts", Context.MODE_PRIVATE);
        String state = prefs.getString(key, null);
        if (state == null || state.length() != count) {
            StringBuilder initial = new StringBuilder();
            for (int i = 0; i < count; i++) initial.append('0');
            state = initial.toString();
        }
        if (index < 0 || index >= count) return;
        char[] chars = state.toCharArray();
        if (chars[index] != '0') return;
        chars[index] = '1';
        boolean failed = resultCode != android.app.Activity.RESULT_OK;
        String priorFailure = prefs.getString(failKey, "");
        if (failed && priorFailure.isEmpty()) priorFailure = "android_sms_result_" + resultCode;
        String updated = new String(chars);
        prefs.edit().putString(key, updated).putString(failKey, priorFailure).apply();
        boolean complete = true;
        for (char c : chars) if (c == '0') { complete = false; break; }
        if (complete) {
            prefs.edit().remove(key).remove(failKey).apply();
            acknowledge(context, jobId, claimToken, priorFailure.isEmpty(), priorFailure);
        }
    }

    private void acknowledge(String jobId, String claimToken, boolean success, String error) {
        acknowledge(this, jobId, claimToken, success, error);
    }

    private static void acknowledge(Context context, String jobId, String claimToken, boolean success, String error) {
        if (jobId == null || jobId.isEmpty() || claimToken == null || claimToken.isEmpty()) return;
        String token = SmsGatewaySecureStore.read(context);
        if (token.isEmpty()) return;
        ExecutorService executor = Executors.newSingleThreadExecutor();
        executor.execute(() -> {
            try {
                JSONObject body = new JSONObject();
                body.put("action", "gateway_ack");
                body.put("jobId", jobId);
                body.put("claimToken", claimToken);
                body.put("success", success);
                body.put("error", error == null ? "" : error);
                post(token, body);
            } catch (Exception ignored) {
            } finally {
                executor.shutdown();
            }
        });
    }

    private static JSONObject post(String token, JSONObject body) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(API).openConnection();
        connection.setRequestMethod("POST");
        connection.setConnectTimeout(10000);
        connection.setReadTimeout(12000);
        connection.setDoOutput(true);
        connection.setRequestProperty("Content-Type", "application/json");
        connection.setRequestProperty("apikey", API_KEY);
        connection.setRequestProperty("Authorization", "Bearer " + token);
        byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
        try (OutputStream output = connection.getOutputStream()) { output.write(bytes); }
        int status = connection.getResponseCode();
        InputStream input = status >= 200 && status < 300 ? connection.getInputStream() : connection.getErrorStream();
        StringBuilder response = new StringBuilder();
        if (input != null) {
            try (BufferedReader reader = new BufferedReader(new InputStreamReader(input, StandardCharsets.UTF_8))) {
                String line;
                while ((line = reader.readLine()) != null) response.append(line);
            }
        }
        connection.disconnect();
        if (status < 200 || status >= 300) throw new IllegalStateException("gateway_http_" + status);
        return new JSONObject(response.toString());
    }

    private boolean isInternetOnline() {
        try {
            ConnectivityManager manager = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
            Network network = manager.getActiveNetwork();
            if (network == null) return false;
            NetworkCapabilities caps = manager.getNetworkCapabilities(network);
            return caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                    && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED);
        } catch (Exception ignored) { return false; }
    }

    private boolean isSimReady() {
        try {
            TelephonyManager manager = (TelephonyManager) getSystemService(TELEPHONY_SERVICE);
            if (Build.VERSION.SDK_INT >= 26) {
                int slots = Math.max(1, manager.getPhoneCount());
                for (int i = 0; i < slots; i++) {
                    if (manager.getSimState(i) == TelephonyManager.SIM_STATE_READY) return true;
                }
                return false;
            }
            return manager.getSimState() == TelephonyManager.SIM_STATE_READY;
        } catch (Exception ignored) { return false; }
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel channel = new NotificationChannel(CHANNEL, "درگاه پیامک بیمه‌بان",
                    NotificationManager.IMPORTANCE_LOW);
            channel.setDescription("وضعیت اتصال و ارسال پیامک از سیم‌کارت گوشی درگاه");
            NotificationManager manager = getSystemService(NotificationManager.class);
            manager.createNotificationChannel(channel);
        }
    }

    private Notification notification(String text) {
        Intent launch = new Intent(this, MainActivity.class);
        PendingIntent pending = PendingIntent.getActivity(this, 6407, launch,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        if (Build.VERSION.SDK_INT >= 26) {
            return new Notification.Builder(this, CHANNEL)
                    .setSmallIcon(android.R.drawable.stat_notify_chat)
                    .setContentTitle("بیمه‌بان پرو · درگاه پیامک")
                    .setContentText(text).setContentIntent(pending).setOngoing(true).build();
        }
        return new Notification.Builder(this)
                .setSmallIcon(android.R.drawable.stat_notify_chat)
                .setContentTitle("بیمه‌بان پرو · درگاه پیامک")
                .setContentText(text).setContentIntent(pending).setOngoing(true).build();
    }

    private void updateNotification(String text) {
        NotificationManager manager = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        manager.notify(NOTIFICATION_ID, notification(text));
    }

    @Override public void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        worker.shutdownNow();
        super.onDestroy();
    }
}
