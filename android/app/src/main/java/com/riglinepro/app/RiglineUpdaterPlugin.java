package com.riglinepro.app;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "RiglineUpdater")
public class RiglineUpdaterPlugin extends Plugin {

    private static final int MAX_REDIRECTS = 10;
    private static final int CONNECT_TIMEOUT_MS = 20_000;
    private static final int READ_TIMEOUT_MS = 60_000;
    private static final String UPDATES_SUBDIR = "updates";
    private static final String APK_MIME_TYPE = "application/vnd.android.package-archive";

    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    @Override
    protected void handleOnDestroy() {
        executor.shutdownNow();
        super.handleOnDestroy();
    }

    private boolean hasInstallPackagesPermission() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            return getContext().getPackageManager().canRequestPackageInstalls();
        }
        return true;
    }

    @PluginMethod
    public void canRequestPackageInstalls(PluginCall call) {
        JSObject result = new JSObject();
        result.put("granted", hasInstallPackagesPermission());
        call.resolve(result);
    }

    @PluginMethod
    public void openUnknownSourcesSettings(PluginCall call) {
        JSObject result = new JSObject();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                Intent intent = new Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + getContext().getPackageName())
                );
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(intent);
                result.put("opened", true);
                call.resolve(result);
            } catch (Exception e) {
                call.reject("Failed to open Unknown Sources settings: " + e.getMessage(), e);
            }
        } else {
            result.put("opened", false);
            call.resolve(result);
        }
    }

    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        final String downloadUrl = call.getString("url");
        if (downloadUrl == null || downloadUrl.trim().isEmpty()) {
            call.reject("Download URL is required.", "INVALID_URL");
            return;
        }
        final String trimmedUrl = downloadUrl.trim();
        if (!trimmedUrl.startsWith("https://") && !trimmedUrl.startsWith("http://")) {
            call.reject("Download URL must use http or https.", "INVALID_URL");
            return;
        }

        final String rawFileName = call.getString("fileName", "RigLine-Pro-update.apk");
        final String safeFileName = sanitizeFileName(rawFileName);
        final String expectedSha256 = call.getString("sha256", "").trim().toLowerCase(Locale.US);

        executor.execute(() -> {
            HttpURLConnection connection = null;
            File tempFile = null;
            try {
                File updatesDir = new File(getContext().getCacheDir(), UPDATES_SUBDIR);
                if (!updatesDir.exists() && !updatesDir.mkdirs()) {
                    call.reject("Unable to create cache updates directory.", "IO_ERROR");
                    return;
                }

                // Clean up older temporary/APK files in updates cache before downloading
                File[] existingFiles = updatesDir.listFiles();
                if (existingFiles != null) {
                    for (File existing : existingFiles) {
                        if (existing.isFile()) {
                            //noinspection ResultOfMethodCallIgnored
                            existing.delete();
                        }
                    }
                }

                File targetFile = new File(updatesDir, safeFileName);
                tempFile = new File(updatesDir, safeFileName + ".part");

                connection = openWithRedirects(trimmedUrl);
                int statusCode = connection.getResponseCode();
                if (statusCode < 200 || statusCode >= 300) {
                    call.reject("APK download failed with HTTP status " + statusCode, "HTTP_ERROR");
                    return;
                }

                long totalBytes = connection.getContentLengthLong();
                MessageDigest digest = MessageDigest.getInstance("SHA-256");

                emitProgress(0, 0L, totalBytes);

                long downloadedBytes = 0L;
                long lastEmitMs = 0L;
                int lastPercent = -1;

                try (InputStream input = new BufferedInputStream(connection.getInputStream());
                     FileOutputStream output = new FileOutputStream(tempFile)) {
                    byte[] buffer = new byte[8192];
                    int bytesRead;
                    while ((bytesRead = input.read(buffer)) != -1) {
                        output.write(buffer, 0, bytesRead);
                        digest.update(buffer, 0, bytesRead);
                        downloadedBytes += bytesRead;

                        long now = System.currentTimeMillis();
                        int percent = totalBytes > 0
                            ? (int) Math.min(100L, Math.round((downloadedBytes * 100.0) / totalBytes))
                            : -1;

                        if (now - lastEmitMs >= 100L || (percent >= 0 && percent != lastPercent)) {
                            emitProgress(percent >= 0 ? percent : 0, downloadedBytes, totalBytes);
                            lastEmitMs = now;
                            lastPercent = percent;
                        }
                    }
                    output.flush();
                }

                String actualSha256 = toHex(digest.digest());

                if (!expectedSha256.isEmpty() && !expectedSha256.equals(actualSha256)) {
                    //noinspection ResultOfMethodCallIgnored
                    tempFile.delete();
                    call.reject(
                        "SHA-256 verification failed. Expected " + expectedSha256 + " but got " + actualSha256,
                        "CHECKSUM_MISMATCH"
                    );
                    return;
                }

                if (targetFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    targetFile.delete();
                }
                if (!tempFile.renameTo(targetFile)) {
                    call.reject("Failed to finalize downloaded APK file.", "IO_ERROR");
                    return;
                }
                tempFile = null;

                emitProgress(100, downloadedBytes, totalBytes > 0 ? totalBytes : downloadedBytes);

                if (!hasInstallPackagesPermission()) {
                    JSObject result = new JSObject();
                    result.put("status", "needs_permission");
                    result.put("filePath", targetFile.getAbsolutePath());
                    result.put("sha256", actualSha256);
                    call.resolve(result);
                    return;
                }

                launchApkInstaller(targetFile);

                JSObject result = new JSObject();
                result.put("status", "installing");
                result.put("filePath", targetFile.getAbsolutePath());
                result.put("sha256", actualSha256);
                call.resolve(result);
            } catch (Exception e) {
                if (tempFile != null && tempFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    tempFile.delete();
                }
                call.reject("APK download/install error: " + e.getMessage(), "DOWNLOAD_ERROR", e);
            } finally {
                if (connection != null) {
                    connection.disconnect();
                }
            }
        });
    }

    @PluginMethod
    public void installDownloadedApk(PluginCall call) {
        final String filePath = call.getString("filePath");
        if (filePath == null || filePath.trim().isEmpty()) {
            call.reject("filePath is required.", "INVALID_PATH");
            return;
        }

        try {
            File updatesDir = new File(getContext().getCacheDir(), UPDATES_SUBDIR).getCanonicalFile();
            File apkFile = new File(filePath).getCanonicalFile();

            String updatesPrefix = updatesDir.getPath() + File.separator;
            if (!apkFile.getPath().startsWith(updatesPrefix)) {
                call.reject("APK path must be inside the app updates cache directory.", "INVALID_PATH");
                return;
            }
            if (!apkFile.exists() || !apkFile.isFile()) {
                call.reject("Downloaded APK file not found.", "FILE_NOT_FOUND");
                return;
            }

            if (!hasInstallPackagesPermission()) {
                JSObject result = new JSObject();
                result.put("status", "needs_permission");
                result.put("filePath", apkFile.getAbsolutePath());
                call.resolve(result);
                return;
            }

            launchApkInstaller(apkFile);

            JSObject result = new JSObject();
            result.put("status", "installing");
            result.put("filePath", apkFile.getAbsolutePath());
            call.resolve(result);
        } catch (Exception e) {
            call.reject("Failed to launch APK installer: " + e.getMessage(), "INSTALL_ERROR", e);
        }
    }

    private HttpURLConnection openWithRedirects(String startUrl) throws IOException {
        String currentUrl = startUrl;
        for (int hops = 0; hops <= MAX_REDIRECTS; hops++) {
            URL parsedUrl = new URL(currentUrl);
            HttpURLConnection conn = (HttpURLConnection) parsedUrl.openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
            conn.setReadTimeout(READ_TIMEOUT_MS);
            conn.setRequestMethod("GET");
            conn.setRequestProperty("User-Agent", "RigLinePro-Android-Updater");
            conn.setRequestProperty("Accept", "application/octet-stream, */*");

            int code = conn.getResponseCode();
            if (code == HttpURLConnection.HTTP_MOVED_PERM
                || code == HttpURLConnection.HTTP_MOVED_TEMP
                || code == HttpURLConnection.HTTP_SEE_OTHER
                || code == 307
                || code == 308) {
                String location = conn.getHeaderField("Location");
                conn.disconnect();
                if (location == null || location.trim().isEmpty()) {
                    throw new IOException("Redirect response missing Location header (HTTP " + code + ")");
                }
                URL nextUrl = new URL(parsedUrl, location.trim());
                String protocol = nextUrl.getProtocol();
                if (!"https".equalsIgnoreCase(protocol) && !"http".equalsIgnoreCase(protocol)) {
                    throw new IOException("Blocked redirect to unsupported protocol: " + protocol);
                }
                currentUrl = nextUrl.toString();
                continue;
            }
            return conn;
        }
        throw new IOException("Too many HTTP redirects while downloading APK.");
    }

    private void launchApkInstaller(File apkFile) {
        Context ctx = getContext();
        String authority = ctx.getPackageName() + ".fileprovider";
        Uri apkUri = FileProvider.getUriForFile(ctx, authority, apkFile);

        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(apkUri, APK_MIME_TYPE);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        ctx.startActivity(intent);
    }

    private void emitProgress(int percent, long downloadedBytes, long totalBytes) {
        JSObject data = new JSObject();
        data.put("percent", percent);
        data.put("downloadedBytes", downloadedBytes);
        data.put("totalBytes", totalBytes);
        notifyListeners("downloadProgress", data);
    }

    private static String sanitizeFileName(String raw) {
        String candidate = raw == null ? "" : raw.trim();
        int slashIdx = Math.max(candidate.lastIndexOf('/'), candidate.lastIndexOf('\\'));
        if (slashIdx >= 0) {
            candidate = candidate.substring(slashIdx + 1);
        }
        candidate = candidate.replaceAll("[^A-Za-z0-9._-]", "_");
        if (candidate.isEmpty() || ".".equals(candidate) || "..".equals(candidate)) {
            candidate = "RigLine-Pro-update.apk";
        }
        if (!candidate.toLowerCase(Locale.US).endsWith(".apk")) {
            candidate = candidate + ".apk";
        }
        return candidate;
    }

    private static String toHex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(String.format(Locale.US, "%02x", b & 0xff));
        }
        return sb.toString();
    }
}
