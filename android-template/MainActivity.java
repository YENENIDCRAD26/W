package com.alaghalab.browser;

import android.Manifest;
import android.app.DownloadManager;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.View;
import android.view.Window;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.JavascriptInterface;
import android.webkit.URLUtil;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.Toast;
import androidx.activity.OnBackPressedCallback;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;

public class MainActivity extends BridgeActivity {

    private static final int DARK_BG = Color.parseColor("#090d16");
    private static final int PERMISSION_REQUEST_CODE = 4201;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        Window window = getWindow();
        if (window != null) {
            window.setStatusBarColor(DARK_BG);
            window.setNavigationBarColor(DARK_BG);
            View decorView = window.getDecorView();
            if (decorView != null) {
                decorView.setBackgroundColor(DARK_BG);
                WindowInsetsControllerCompat controller =
                    WindowCompat.getInsetsController(window, decorView);
                if (controller != null) {
                    controller.setAppearanceLightStatusBars(false);
                    controller.setAppearanceLightNavigationBars(false);
                }
            }
        }

        requestCorePermissions();

        if (this.bridge != null && this.bridge.getWebView() != null) {
            WebView webView = this.bridge.getWebView();
            webView.setBackgroundColor(DARK_BG);
            webView.setLayerType(View.LAYER_TYPE_HARDWARE, null);

            CookieManager cookieManager = CookieManager.getInstance();
            cookieManager.setAcceptCookie(true);
            cookieManager.setAcceptThirdPartyCookies(webView, true);

            WebSettings settings = webView.getSettings();
            settings.setJavaScriptEnabled(true);
            settings.setDomStorageEnabled(true);
            settings.setDatabaseEnabled(true);
            settings.setAllowFileAccess(true);
            settings.setAllowContentAccess(true);
            settings.setMediaPlaybackRequiresUserGesture(false);
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
            settings.setUseWideViewPort(true);
            settings.setLoadWithOverviewMode(true);
            settings.setBuiltInZoomControls(true);
            settings.setDisplayZoomControls(false);
            settings.setCacheMode(WebSettings.LOAD_DEFAULT);
            settings.setJavaScriptCanOpenWindowsAutomatically(true);

            webView.addJavascriptInterface(new AndroidNativeBridge(this), "AlaghalabAndroid");

            // Native Android DownloadManager integration for files, videos, images, and data/blob saves
            webView.setDownloadListener(new DownloadListener() {
                @Override
                public void onDownloadStart(
                    String url,
                    String userAgent,
                    String contentDisposition,
                    String mimetype,
                    long contentLength
                ) {
                    try {
                        if (url == null || url.isEmpty()) {
                            return;
                        }
                        if (url.startsWith("data:")) {
                            saveDataUriToDownloads(url, URLUtil.guessFileName(url, contentDisposition, mimetype), mimetype);
                            return;
                        }
                        if (!url.startsWith("http://") && !url.startsWith("https://")) {
                            return;
                        }
                        String fileName = URLUtil.guessFileName(url, contentDisposition, mimetype);
                        DownloadManager.Request request = new DownloadManager.Request(Uri.parse(url));
                        if (mimetype != null && !mimetype.isEmpty()) {
                            request.setMimeType(mimetype);
                        }
                        String cookies = CookieManager.getInstance().getCookie(url);
                        if (cookies != null) {
                            request.addRequestHeader("cookie", cookies);
                        }
                        if (userAgent != null) {
                            request.addRequestHeader("User-Agent", userAgent);
                        }
                        request.setTitle(fileName);
                        request.setDescription("Alaghalab Browser");
                        request.setNotificationVisibility(
                            DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED
                        );
                        request.setDestinationInExternalPublicDir(
                            Environment.DIRECTORY_DOWNLOADS,
                            fileName
                        );

                        DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
                        if (dm != null) {
                            dm.enqueue(request);
                            Toast.makeText(
                                getApplicationContext(),
                                "بدأ التنزيل: " + fileName,
                                Toast.LENGTH_SHORT
                            ).show();
                        }
                    } catch (Exception ignored) {
                        Toast.makeText(
                            getApplicationContext(),
                            "تعذر بدء التنزيل",
                            Toast.LENGTH_SHORT
                        ).show();
                    }
                }
            });
        }

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (bridge != null && bridge.getWebView() != null && bridge.getWebView().canGoBack()) {
                    bridge.getWebView().goBack();
                } else {
                    setEnabled(false);
                    getOnBackPressedDispatcher().onBackPressed();
                    setEnabled(true);
                }
            }
        });
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
    }

    private void requestCorePermissions() {
        List<String> needed = new ArrayList<>();
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
            != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.RECORD_AUDIO);
        }
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.POST_NOTIFICATIONS);
        }
        if (Build.VERSION.SDK_INT <= 29 &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.WRITE_EXTERNAL_STORAGE)
                != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.WRITE_EXTERNAL_STORAGE);
        }
        if (!needed.isEmpty()) {
            ActivityCompat.requestPermissions(
                this,
                needed.toArray(new String[0]),
                PERMISSION_REQUEST_CODE
            );
        }
    }

    private void saveDataUriToDownloads(String dataUri, String fileName, String mimeType) {
        try {
            int commaIdx = dataUri.indexOf(',');
            if (commaIdx <= 0) return;
            String meta = dataUri.substring(5, commaIdx);
            String payload = dataUri.substring(commaIdx + 1);
            byte[] bytes = meta.contains(";base64")
                ? Base64.decode(payload, Base64.DEFAULT)
                : Uri.decode(payload).getBytes("UTF-8");

            String safeMime = (mimeType != null && !mimeType.isEmpty()) ? mimeType : "application/octet-stream";
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentValues values = new ContentValues();
                values.put(MediaStore.Downloads.DISPLAY_NAME, fileName);
                values.put(MediaStore.Downloads.MIME_TYPE, safeMime);
                values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                ContentResolver resolver = getContentResolver();
                Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (uri != null) {
                    try (OutputStream os = resolver.openOutputStream(uri)) {
                        if (os != null) os.write(bytes);
                    }
                }
            } else {
                File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
                if (dir != null && (dir.exists() || dir.mkdirs())) {
                    try (FileOutputStream fos = new FileOutputStream(new File(dir, fileName))) {
                        fos.write(bytes);
                    }
                }
            }
            Toast.makeText(getApplicationContext(), "تم حفظ الملف: " + fileName, Toast.LENGTH_SHORT).show();
        } catch (Exception ignored) {
            Toast.makeText(getApplicationContext(), "تعذر حفظ الملف", Toast.LENGTH_SHORT).show();
        }
    }

    public class AndroidNativeBridge {
        private final Context ctx;
        AndroidNativeBridge(Context ctx) {
            this.ctx = ctx;
        }

        @JavascriptInterface
        public boolean isAndroidNative() {
            return true;
        }

        @JavascriptInterface
        public String getPlatformVersion() {
            return "Android " + Build.VERSION.RELEASE + " (SDK " + Build.VERSION.SDK_INT + ")";
        }

        @JavascriptInterface
        public void enqueueDownload(String url, String fileName, String mimeType) {
            runOnUiThread(() -> {
                try {
                    if (url == null) return;
                    if (url.startsWith("data:")) {
                        saveDataUriToDownloads(url, fileName != null ? fileName : "download.bin", mimeType);
                        return;
                    }
                    if (!url.startsWith("http://") && !url.startsWith("https://")) return;
                    String safeName = (fileName != null && !fileName.isEmpty())
                        ? fileName
                        : URLUtil.guessFileName(url, null, mimeType);
                    DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
                    if (mimeType != null && !mimeType.isEmpty()) req.setMimeType(mimeType);
                    req.setTitle(safeName);
                    req.setDescription("Alaghalab Browser");
                    req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                    req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, safeName);
                    DownloadManager dm = (DownloadManager) ctx.getSystemService(Context.DOWNLOAD_SERVICE);
                    if (dm != null) {
                        dm.enqueue(req);
                        Toast.makeText(ctx, "بدأ التنزيل: " + safeName, Toast.LENGTH_SHORT).show();
                    }
                } catch (Exception ignored) {
                    Toast.makeText(ctx, "تعذر بدء التنزيل", Toast.LENGTH_SHORT).show();
                }
            });
        }
    }
}
