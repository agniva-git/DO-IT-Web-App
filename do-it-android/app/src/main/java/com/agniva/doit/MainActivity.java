package com.agniva.doit;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.Window;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import androidx.core.content.FileProvider;
import androidx.core.content.pm.PackageInfoCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import java.io.BufferedInputStream;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private static final String ALLOWED_APK_PREFIX = "https://github.com/agniva-git/DO-IT-Web-App/";
    private static final String DEFAULT_VERSION_URL =
        "https://github.com/agniva-git/DO-IT-Web-App/releases/download/latest-apk/version.json";
    private static final String AUTH_PREFS_NAME = "do_it_auth_vault";
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final AtomicBoolean isDownloading = new AtomicBoolean(false);

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        Window window = getWindow();
        // Allow content to extend edge-to-edge behind system bars
        WindowCompat.setDecorFitsSystemWindows(window, false);

        // Transparent status bar and navigation bar so the app background shines through
        window.setStatusBarColor(Color.TRANSPARENT);
        window.setNavigationBarColor(Color.TRANSPARENT);

        // Keep light/white icons on the dark midnight blue background
        WindowInsetsControllerCompat insetsController =
            WindowCompat.getInsetsController(window, window.getDecorView());
        if (insetsController != null) {
            insetsController.setAppearanceLightStatusBars(false);
            insetsController.setAppearanceLightNavigationBars(false);
        }

        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().addJavascriptInterface(new DoItNativeBridge(), "DoItNative");
        }
    }

    @Override
    public void onDestroy() {
        executor.shutdownNow();
        super.onDestroy();
    }

    private boolean isAllowedWebOrigin(String url) {
        if (url == null) return false;
        return url.startsWith("https://do-it-web.vercel.app")
            || url.startsWith("http://localhost")
            || url.startsWith("https://localhost")
            || url.startsWith("capacitor://localhost");
    }

    private void emitEvent(final String eventName, final JSONObject detail) {
        runOnUiThread(() -> {
            if (getBridge() == null || getBridge().getWebView() == null) return;
            WebView webView = getBridge().getWebView();
            String script =
                "window.dispatchEvent(new CustomEvent(" + JSONObject.quote(eventName) + ", { detail: "
                    + detail.toString() + " }));";
            webView.evaluateJavascript(script, null);
        });
    }

    private HttpURLConnection openWithRedirects(String targetUrl) throws Exception {
        String currentUrl = targetUrl;
        for (int i = 0; i < 6; i++) {
            HttpURLConnection conn = (HttpURLConnection) new URL(currentUrl).openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(60000);
            conn.setUseCaches(false);
            conn.setRequestProperty("Cache-Control", "no-cache");
            conn.setRequestProperty("User-Agent", "DO-IT-Android-Updater/1.0");
            int code = conn.getResponseCode();
            if (code == HttpURLConnection.HTTP_MOVED_PERM
                || code == HttpURLConnection.HTTP_MOVED_TEMP
                || code == HttpURLConnection.HTTP_SEE_OTHER
                || code == 307
                || code == 308) {
                String location = conn.getHeaderField("Location");
                conn.disconnect();
                if (location == null || !location.startsWith("https://")) {
                    throw new IllegalStateException("Invalid redirect location");
                }
                currentUrl = location;
                continue;
            }
            return conn;
        }
        throw new IllegalStateException("Too many redirects");
    }

    public class DoItNativeBridge {
        @JavascriptInterface
        public void saveAuthSession(final String token, final String refreshToken, final String userJson) {
            try {
                SharedPreferences prefs = getSharedPreferences(AUTH_PREFS_NAME, Context.MODE_PRIVATE);
                SharedPreferences.Editor editor = prefs.edit();
                if (token != null) editor.putString("token", token);
                if (refreshToken != null) editor.putString("refreshToken", refreshToken);
                if (userJson != null) editor.putString("userJson", userJson);
                editor.commit();
            } catch (Exception ignored) {
                // Ignore storage write failures
            }
        }

        @JavascriptInterface
        public String getAuthSession() {
            try {
                SharedPreferences prefs = getSharedPreferences(AUTH_PREFS_NAME, Context.MODE_PRIVATE);
                String token = prefs.getString("token", "");
                String refreshToken = prefs.getString("refreshToken", "");
                String userJson = prefs.getString("userJson", "");
                if (token.isEmpty() && refreshToken.isEmpty() && userJson.isEmpty()) {
                    return "";
                }
                JSONObject obj = new JSONObject();
                obj.put("token", token);
                obj.put("refreshToken", refreshToken);
                obj.put("userJson", userJson);
                return obj.toString();
            } catch (Exception e) {
                return "";
            }
        }

        @JavascriptInterface
        public void clearAuthSession() {
            try {
                SharedPreferences prefs = getSharedPreferences(AUTH_PREFS_NAME, Context.MODE_PRIVATE);
                prefs.edit().clear().commit();
            } catch (Exception ignored) {
                // Ignore
            }
        }

        @JavascriptInterface
        public int getVersionCode() {
            try {
                PackageInfo pInfo = getPackageManager().getPackageInfo(getPackageName(), 0);
                return (int) PackageInfoCompat.getLongVersionCode(pInfo);
            } catch (Exception e) {
                return 1;
            }
        }

        @JavascriptInterface
        public String getVersionName() {
            try {
                PackageInfo pInfo = getPackageManager().getPackageInfo(getPackageName(), 0);
                return pInfo.versionName != null ? pInfo.versionName : "1.0";
            } catch (Exception e) {
                return "1.0";
            }
        }

        @JavascriptInterface
        public void openExternalUrl(final String url) {
            if (url == null || !url.startsWith("https://")) return;
            runOnUiThread(() -> {
                if (getBridge() == null || getBridge().getWebView() == null) return;
                if (!isAllowedWebOrigin(getBridge().getWebView().getUrl())) return;
                Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(intent);
            });
        }

        @JavascriptInterface
        public void checkApkUpdate(final String versionUrl) {
            final String target =
                (versionUrl != null && versionUrl.startsWith(ALLOWED_APK_PREFIX))
                    ? versionUrl
                    : DEFAULT_VERSION_URL;
            runOnUiThread(() -> {
                if (getBridge() == null || getBridge().getWebView() == null) return;
                if (!isAllowedWebOrigin(getBridge().getWebView().getUrl())) return;
                executor.execute(() -> {
                    HttpURLConnection conn = null;
                    try {
                        conn = openWithRedirects(target);
                        if (conn.getResponseCode() != HttpURLConnection.HTTP_OK) return;
                        StringBuilder sb = new StringBuilder();
                        try (BufferedReader reader = new BufferedReader(
                            new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
                            String line;
                            while ((line = reader.readLine()) != null) {
                                sb.append(line);
                            }
                        }
                        JSONObject json = new JSONObject(sb.toString());
                        emitEvent("doit-apk-version", json);
                    } catch (Exception ignored) {
                        // Non-fatal: UpdateBanner will fall back to GitHub REST API if needed
                    } finally {
                        if (conn != null) conn.disconnect();
                    }
                });
            });
        }

        @JavascriptInterface
        public void downloadAndInstallApk(final String apkUrl) {
            if (apkUrl == null || !apkUrl.startsWith(ALLOWED_APK_PREFIX)) return;

            runOnUiThread(() -> {
                if (getBridge() == null || getBridge().getWebView() == null) return;
                if (!isAllowedWebOrigin(getBridge().getWebView().getUrl())) return;

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                    && !getPackageManager().canRequestPackageInstalls()) {
                    try {
                        JSONObject detail = new JSONObject();
                        detail.put("status", "permission_required");
                        emitEvent("doit-apk-update", detail);
                    } catch (Exception ignored) {}
                    Intent permIntent = new Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + getPackageName())
                    );
                    permIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(permIntent);
                    return;
                }

                if (!isDownloading.compareAndSet(false, true)) return;

                executor.execute(() -> {
                    HttpURLConnection conn = null;
                    try {
                        JSONObject startDetail = new JSONObject();
                        startDetail.put("status", "downloading");
                        startDetail.put("progress", 0);
                        emitEvent("doit-apk-update", startDetail);

                        conn = openWithRedirects(apkUrl);
                        if (conn.getResponseCode() != HttpURLConnection.HTTP_OK) {
                            throw new IllegalStateException("Download failed with HTTP " + conn.getResponseCode());
                        }

                        long totalLength = conn.getContentLengthLong();
                        File updatesDir = new File(getCacheDir(), "updates");
                        if (!updatesDir.exists()) updatesDir.mkdirs();
                        File outFile = new File(updatesDir, "DO-IT.apk");
                        File tmpFile = new File(updatesDir, "DO-IT.apk.part");

                        try (InputStream in = new BufferedInputStream(conn.getInputStream());
                             FileOutputStream out = new FileOutputStream(tmpFile)) {
                            byte[] buffer = new byte[16384];
                            long downloaded = 0;
                            int lastPct = -1;
                            int read;
                            while ((read = in.read(buffer)) != -1) {
                                out.write(buffer, 0, read);
                                downloaded += read;
                                if (totalLength > 0) {
                                    int pct = (int) ((downloaded * 100L) / totalLength);
                                    if (pct >= lastPct + 5 || pct == 100) {
                                        lastPct = pct;
                                        JSONObject prog = new JSONObject();
                                        prog.put("status", "downloading");
                                        prog.put("progress", pct);
                                        emitEvent("doit-apk-update", prog);
                                    }
                                }
                            }
                            out.flush();
                        }

                        if (tmpFile.length() < 100_000) {
                            throw new IllegalStateException("Downloaded APK appears incomplete");
                        }
                        if (outFile.exists()) outFile.delete();
                        if (!tmpFile.renameTo(outFile)) {
                            throw new IllegalStateException("Could not finalize APK file");
                        }

                        JSONObject installDetail = new JSONObject();
                        installDetail.put("status", "installing");
                        installDetail.put("progress", 100);
                        emitEvent("doit-apk-update", installDetail);

                        Uri apkUri = FileProvider.getUriForFile(
                            MainActivity.this,
                            getPackageName() + ".fileprovider",
                            outFile
                        );
                        Intent installIntent = new Intent(Intent.ACTION_VIEW);
                        installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
                        installIntent.addFlags(
                            Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION
                        );
                        startActivity(installIntent);
                    } catch (Exception e) {
                        try {
                            JSONObject errDetail = new JSONObject();
                            errDetail.put("status", "error");
                            errDetail.put("message", e.getMessage() != null ? e.getMessage() : "Download failed");
                            emitEvent("doit-apk-update", errDetail);
                        } catch (Exception ignored) {}
                    } finally {
                        if (conn != null) conn.disconnect();
                        isDownloading.set(false);
                    }
                });
            });
        }
    }
}
