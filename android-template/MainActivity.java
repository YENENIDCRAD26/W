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
import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.GZIPInputStream;
import java.util.zip.InflaterInputStream;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {

    private static final int DARK_BG = Color.parseColor("#090d16");
    private static final int PERMISSION_REQUEST_CODE = 4201;

    private LocalGatewayServer localGateway;
    private volatile int localGatewayPort = 0;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        startLocalGateway();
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
                            saveDataUriToDownloads(
                                url,
                                URLUtil.guessFileName(url, contentDisposition, mimetype),
                                mimetype
                            );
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

    private synchronized void startLocalGateway() {
        if (localGateway != null && localGatewayPort > 0) {
            return;
        }
        try {
            localGateway = new LocalGatewayServer(this);
            localGatewayPort = localGateway.startAndGetPort();
        } catch (Exception ignored) {
            localGatewayPort = 0;
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (localGatewayPort <= 0) {
            startLocalGateway();
        }
    }

    @Override
    public void onDestroy() {
        if (localGateway != null) {
            localGateway.stopServer();
            localGateway = null;
        }
        super.onDestroy();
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
                : Uri.decode(payload).getBytes(StandardCharsets.UTF_8);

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
        public int getLocalGatewayPort() {
            return localGatewayPort;
        }

        @JavascriptInterface
        public String getLocalGatewayUrl() {
            return localGatewayPort > 0 ? ("http://127.0.0.1:" + localGatewayPort) : "";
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

    /**
     * Built-in Loopback HTTP/1.1 Gateway Server inside the Android APK.
     * Enables CORS-free web browsing, search engine fetching, Range video streaming,
     * HLS playlist rewriting, CSS asset proxying, and file downloads without external servers.
     */
    private static class LocalGatewayServer {
        private static final String MOBILE_UA =
            "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
        private static final String DESKTOP_UA =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

        private final Context appContext;
        private ServerSocket serverSocket;
        private ExecutorService pool;
        private volatile boolean running = false;
        private int port = 0;

        LocalGatewayServer(Context context) {
            this.appContext = context.getApplicationContext();
        }

        int startAndGetPort() throws IOException {
            serverSocket = new ServerSocket(0, 64, InetAddress.getByName("127.0.0.1"));
            port = serverSocket.getLocalPort();
            running = true;
            pool = Executors.newCachedThreadPool();
            Thread acceptThread = new Thread(() -> {
                while (running && serverSocket != null && !serverSocket.isClosed()) {
                    try {
                        final Socket client = serverSocket.accept();
                        if (pool != null && !pool.isShutdown()) {
                            pool.execute(() -> handleClient(client));
                        }
                    } catch (Exception ignored) {
                        if (!running) break;
                    }
                }
            }, "AlaghalabGatewayAccept");
            acceptThread.setDaemon(true);
            acceptThread.start();
            return port;
        }

        void stopServer() {
            running = false;
            try {
                if (serverSocket != null) serverSocket.close();
            } catch (Exception ignored) {
            }
            if (pool != null) {
                pool.shutdownNow();
            }
        }

        private void handleClient(Socket socket) {
            try {
                socket.setSoTimeout(30000);
                InputStream in = new BufferedInputStream(socket.getInputStream());
                OutputStream out = socket.getOutputStream();

                String requestLine = readLineAscii(in);
                if (requestLine == null || requestLine.isEmpty()) {
                    socket.close();
                    return;
                }
                String[] parts = requestLine.split(" ");
                if (parts.length < 2) {
                    socket.close();
                    return;
                }
                String method = parts[0].toUpperCase(Locale.US);
                String rawTarget = parts[1];

                Map<String, String> reqHeaders = new HashMap<>();
                int contentLength = 0;
                String line;
                while ((line = readLineAscii(in)) != null && !line.isEmpty()) {
                    int idx = line.indexOf(':');
                    if (idx > 0) {
                        String k = line.substring(0, idx).trim().toLowerCase(Locale.US);
                        String v = line.substring(idx + 1).trim();
                        reqHeaders.put(k, v);
                        if ("content-length".equals(k)) {
                            try {
                                contentLength = Math.min(Integer.parseInt(v), 16 * 1024 * 1024);
                            } catch (Exception ignored) {
                            }
                        }
                    }
                }

                byte[] reqBody = new byte[0];
                if (contentLength > 0) {
                    reqBody = readExact(in, contentLength);
                }

                if ("OPTIONS".equals(method)) {
                    sendResponse(out, 204, "No Content", "text/plain", null, new byte[0]);
                    socket.close();
                    return;
                }

                String path = rawTarget;
                String query = "";
                int qIdx = rawTarget.indexOf('?');
                if (qIdx >= 0) {
                    path = rawTarget.substring(0, qIdx);
                    query = rawTarget.substring(qIdx + 1);
                }
                Map<String, String> params = parseQuery(query);

                if ("/api/health".equals(path)) {
                    String json = "{\"ok\":true,\"mode\":\"android-native-gateway\",\"port\":" + port + "}";
                    sendResponse(out, 200, "OK", "application/json; charset=utf-8", null, json.getBytes(StandardCharsets.UTF_8));
                } else if ("/__raw_fetch".equals(path)) {
                    handleRawFetch(out, method, params, reqBody);
                } else if ("/api/vendor/hls.js".equals(path)) {
                    handleHlsVendor(out);
                } else if ("/api/media".equals(path)) {
                    handleMediaProxy(out, params, reqHeaders);
                } else if ("/api/asset".equals(path)) {
                    handleAssetProxy(out, params, reqHeaders);
                } else if ("/api/xhr".equals(path)) {
                    handleXhrProxy(out, method, params, reqHeaders, reqBody);
                } else if ("/api/browse".equals(path)) {
                    handleBrowseProxy(out, params);
                } else {
                    String json = "{\"ok\":false,\"error\":\"Route not handled by local gateway: " + escapeJson(path) + "\"}";
                    sendResponse(out, 404, "Not Found", "application/json; charset=utf-8", null, json.getBytes(StandardCharsets.UTF_8));
                }
            } catch (Exception e) {
                try {
                    String errJson = "{\"ok\":false,\"error\":\"" + escapeJson(String.valueOf(e.getMessage())) + "\"}";
                    sendResponse(socket.getOutputStream(), 502, "Bad Gateway", "application/json; charset=utf-8", null, errJson.getBytes(StandardCharsets.UTF_8));
                } catch (Exception ignored) {
                }
            } finally {
                try {
                    socket.close();
                } catch (Exception ignored) {
                }
            }
        }

        private void handleRawFetch(OutputStream out, String method, Map<String, String> params, byte[] reqBody) throws IOException {
            String targetUrl = params.get("url");
            String reqMethod = "GET";
            String reqBodyStr = null;
            String ua = MOBILE_UA;
            String accept = "text/html,application/xhtml+xml,application/xml;q=0.9,application/json;q=0.8,*/*;q=0.7";
            String acceptLang = "ar-SA,ar;q=0.9,en-US;q=0.8,en;q=0.7";
            int timeoutMs = 15000;
            Map<String, String> customHeaders = new HashMap<>();

            if ("POST".equals(method) && reqBody.length > 0) {
                try {
                    JSONObject obj = new JSONObject(new String(reqBody, StandardCharsets.UTF_8));
                    if (obj.has("url")) targetUrl = obj.optString("url", targetUrl);
                    if (obj.has("method")) reqMethod = obj.optString("method", "GET").toUpperCase(Locale.US);
                    if (obj.has("body") && !obj.isNull("body")) reqBodyStr = obj.optString("body");
                    if (obj.has("timeoutMs")) timeoutMs = Math.max(2000, Math.min(25000, obj.optInt("timeoutMs", 15000)));
                    JSONObject hdrs = obj.optJSONObject("headers");
                    if (hdrs != null) {
                        java.util.Iterator<String> keys = hdrs.keys();
                        while (keys.hasNext()) {
                            String k = keys.next();
                            customHeaders.put(k, hdrs.optString(k));
                        }
                    }
                } catch (Exception ignored) {
                }
            }

            if (targetUrl == null || (!targetUrl.startsWith("http://") && !targetUrl.startsWith("https://"))) {
                sendResponse(out, 400, "Bad Request", "application/json; charset=utf-8", null, "{\"ok\":false,\"error\":\"Invalid URL\"}".getBytes(StandardCharsets.UTF_8));
                return;
            }
            if (isLoopbackHost(targetUrl)) {
                sendResponse(out, 403, "Forbidden", "application/json; charset=utf-8", null, "{\"ok\":false,\"error\":\"Loopback blocked\"}".getBytes(StandardCharsets.UTF_8));
                return;
            }

            if (!customHeaders.containsKey("User-Agent")) customHeaders.put("User-Agent", ua);
            if (!customHeaders.containsKey("Accept")) customHeaders.put("Accept", accept);
            if (!customHeaders.containsKey("Accept-Language")) customHeaders.put("Accept-Language", acceptLang);
            customHeaders.put("Accept-Encoding", "gzip, deflate");

            UpstreamResult res = fetchUpstream(
                targetUrl,
                reqMethod,
                customHeaders,
                reqBodyStr != null ? reqBodyStr.getBytes(StandardCharsets.UTF_8) : null,
                timeoutMs,
                6
            );

            JSONObject json = new JSONObject();
            try {
                json.put("ok", res.status >= 200 && res.status < 400);
                json.put("status", res.status);
                json.put("finalUrl", res.finalUrl);
                json.put("contentType", res.contentType);
                json.put("bodyText", new String(res.body, StandardCharsets.UTF_8));
                if (res.body.length <= 512 * 1024) {
                    json.put("bodyBase64", Base64.encodeToString(res.body, Base64.NO_WRAP));
                }
            } catch (Exception ignored) {
            }
            sendResponse(out, 200, "OK", "application/json; charset=utf-8", null, json.toString().getBytes(StandardCharsets.UTF_8));
        }

        private void handleHlsVendor(OutputStream out) throws IOException {
            File cacheFile = new File(appContext.getCacheDir(), "hls.min.js");
            if (cacheFile.exists() && cacheFile.length() > 10000) {
                byte[] cached = readStreamLimited(new FileInputStream(cacheFile), 4 * 1024 * 1024);
                sendResponse(out, 200, "OK", "application/javascript; charset=utf-8", null, cached);
                return;
            }
            Map<String, String> headers = new HashMap<>();
            headers.put("User-Agent", DESKTOP_UA);
            headers.put("Accept-Encoding", "gzip, deflate");
            UpstreamResult res = fetchUpstream("https://cdn.jsdelivr.net/npm/hls.js@1.5.17/dist/hls.min.js", "GET", headers, null, 15000, 4);
            if (res.status >= 200 && res.status < 300 && res.body.length > 10000) {
                try (FileOutputStream fos = new FileOutputStream(cacheFile)) {
                    fos.write(res.body);
                } catch (Exception ignored) {
                }
                sendResponse(out, 200, "OK", "application/javascript; charset=utf-8", null, res.body);
            } else {
                sendResponse(out, 502, "Bad Gateway", "application/javascript; charset=utf-8", null, "/* hls.js unavailable */".getBytes(StandardCharsets.UTF_8));
            }
        }

        private void handleMediaProxy(OutputStream out, Map<String, String> params, Map<String, String> reqHeaders) throws IOException {
            String targetUrl = params.get("url");
            if (targetUrl == null || (!targetUrl.startsWith("http://") && !targetUrl.startsWith("https://")) || isLoopbackHost(targetUrl)) {
                sendResponse(out, 400, "Bad Request", "text/plain", null, "Invalid media URL".getBytes(StandardCharsets.UTF_8));
                return;
            }
            boolean isDownload = "1".equals(params.get("download"));
            String ref = params.get("ref");
            String rangeHeader = reqHeaders.get("range");

            HttpURLConnection conn = openFollowedConnection(targetUrl, "GET", buildBrowserHeaders(MOBILE_UA, "*/*", ref, rangeHeader), null, 20000, 6);
            int status = conn.getResponseCode();
            String finalUrl = conn.getURL().toString();
            String contentType = conn.getContentType();
            if (contentType == null || contentType.isEmpty()) contentType = "application/octet-stream";

            boolean isM3u8 = finalUrl.toLowerCase(Locale.US).contains(".m3u8")
                || contentType.toLowerCase(Locale.US).contains("mpegurl");

            if (isM3u8 && status >= 200 && status < 300) {
                byte[] raw = readHttpBody(conn, status, 4 * 1024 * 1024);
                String playlist = new String(raw, StandardCharsets.UTF_8);
                String rewritten = rewriteHlsManifest(playlist, finalUrl);
                sendResponse(out, 200, "OK", "application/vnd.apple.mpegurl; charset=utf-8", null, rewritten.getBytes(StandardCharsets.UTF_8));
                return;
            }

            Map<String, String> extraHeaders = new HashMap<>();
            String acceptRanges = conn.getHeaderField("Accept-Ranges");
            if (acceptRanges != null) extraHeaders.put("Accept-Ranges", acceptRanges);
            else extraHeaders.put("Accept-Ranges", "bytes");

            String contentRange = conn.getHeaderField("Content-Range");
            if (contentRange != null) extraHeaders.put("Content-Range", contentRange);

            long contentLen = -1L;
            String contentLenHdr = conn.getHeaderField("Content-Length");
            if (contentLenHdr != null) {
                try {
                    contentLen = Long.parseLong(contentLenHdr.trim());
                } catch (Exception ignored) {
                }
            }
            if (isDownload) {
                String guessed = URLUtil.guessFileName(finalUrl, conn.getHeaderField("Content-Disposition"), contentType);
                extraHeaders.put("Content-Disposition", "attachment; filename=\"" + guessed.replace("\"", "") + "\"");
            }

            String reason = status == 206 ? "Partial Content" : (status >= 400 ? "Upstream Error" : "OK");
            InputStream stream = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
            if (stream == null) {
                sendResponse(out, status, reason, contentType, extraHeaders, new byte[0]);
                return;
            }
            String ce = conn.getContentEncoding();
            if ("gzip".equalsIgnoreCase(ce)) stream = new GZIPInputStream(stream);
            else if ("deflate".equalsIgnoreCase(ce)) stream = new InflaterInputStream(stream);

            streamResponse(out, status, reason, contentType, contentLen > 0 && ce == null ? contentLen : -1, extraHeaders, stream);
            conn.disconnect();
        }

        private void handleAssetProxy(OutputStream out, Map<String, String> params, Map<String, String> reqHeaders) throws IOException {
            String targetUrl = params.get("url");
            if (targetUrl == null || (!targetUrl.startsWith("http://") && !targetUrl.startsWith("https://")) || isLoopbackHost(targetUrl)) {
                sendResponse(out, 400, "Bad Request", "text/plain", null, new byte[0]);
                return;
            }
            String ref = params.get("ref");
            Map<String, String> headers = buildBrowserHeaders(MOBILE_UA, "text/css,*/*;q=0.1", ref, null);
            headers.put("Accept-Encoding", "gzip, deflate");
            UpstreamResult res = fetchUpstream(targetUrl, "GET", headers, null, 15000, 6);
            String ct = res.contentType != null ? res.contentType : "text/css; charset=utf-8";
            if (ct.toLowerCase(Locale.US).contains("css") || res.finalUrl.toLowerCase(Locale.US).contains(".css")) {
                String css = new String(res.body, StandardCharsets.UTF_8);
                String rewritten = rewriteCssUrls(css, res.finalUrl);
                sendResponse(out, res.status >= 200 ? res.status : 200, "OK", "text/css; charset=utf-8", null, rewritten.getBytes(StandardCharsets.UTF_8));
            } else {
                sendResponse(out, res.status >= 200 ? res.status : 200, "OK", ct, null, res.body);
            }
        }

        private void handleXhrProxy(OutputStream out, String method, Map<String, String> params, Map<String, String> reqHeaders, byte[] reqBody) throws IOException {
            String targetUrl = params.get("url");
            if (targetUrl == null || (!targetUrl.startsWith("http://") && !targetUrl.startsWith("https://")) || isLoopbackHost(targetUrl)) {
                sendResponse(out, 400, "Bad Request", "application/json", null, "{\"error\":\"Invalid URL\"}".getBytes(StandardCharsets.UTF_8));
                return;
            }
            String ref = params.get("ref");
            Map<String, String> headers = buildBrowserHeaders(MOBILE_UA, "*/*", ref, null);
            headers.put("Accept-Encoding", "gzip, deflate");
            if (reqHeaders.containsKey("content-type")) headers.put("Content-Type", reqHeaders.get("content-type"));
            UpstreamResult res = fetchUpstream(targetUrl, method, headers, reqBody.length > 0 ? reqBody : null, 15000, 5);
            sendResponse(out, res.status, "OK", res.contentType != null ? res.contentType : "application/json", null, res.body);
        }

        private void handleBrowseProxy(OutputStream out, Map<String, String> params) throws IOException {
            String targetUrl = params.get("url");
            if (targetUrl == null || targetUrl.trim().isEmpty()) {
                sendResponse(out, 400, "Bad Request", "text/html; charset=utf-8", null, "<h3>No URL provided</h3>".getBytes(StandardCharsets.UTF_8));
                return;
            }
            if (!targetUrl.startsWith("http://") && !targetUrl.startsWith("https://")) {
                targetUrl = "https://" + targetUrl;
            }
            if (isLoopbackHost(targetUrl)) {
                sendResponse(out, 403, "Forbidden", "text/html; charset=utf-8", null, "<h3>Loopback access blocked</h3>".getBytes(StandardCharsets.UTF_8));
                return;
            }

            String viewMode = "desktop".equals(params.get("view")) ? "desktop" : "mobile";
            boolean darkMode = !"0".equals(params.get("dark"));
            String ua = "desktop".equals(viewMode) ? DESKTOP_UA : MOBILE_UA;
            Map<String, String> headers = buildBrowserHeaders(ua, "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8", targetUrl, null);
            headers.put("Accept-Encoding", "gzip, deflate");

            UpstreamResult res;
            try {
                res = fetchUpstream(targetUrl, "GET", headers, null, 18000, 6);
            } catch (Exception e) {
                String fallbackHtml = buildFallbackPage(targetUrl, "تعذر الاتصال بالموقع: " + e.getMessage());
                sendResponse(out, 200, "OK", "text/html; charset=utf-8", null, fallbackHtml.getBytes(StandardCharsets.UTF_8));
                return;
            }

            String ct = res.contentType != null ? res.contentType.toLowerCase(Locale.US) : "";
            if (ct.startsWith("image/") || ct.startsWith("video/") || ct.startsWith("audio/") || ct.contains("application/pdf")) {
                String mediaHtml = "<!doctype html><html><body style='margin:0;background:#090d16;display:flex;align-items:center;justify-content:center;min-height:100vh'>"
                    + (ct.startsWith("image/")
                        ? "<img src='" + getProxyBase() + "/api/media?url=" + urlEncode(res.finalUrl) + "&inline=1' style='max-width:100%;max-height:100vh'/>"
                        : ct.startsWith("video/")
                        ? "<video src='" + getProxyBase() + "/api/media?url=" + urlEncode(res.finalUrl) + "&inline=1' controls autoplay playsinline style='max-width:100%;max-height:100vh'></video>"
                        : "<a href='" + getProxyBase() + "/api/media?url=" + urlEncode(res.finalUrl) + "&download=1' style='color:#38bdf8;font-family:sans-serif'>تنزيل الملف</a>")
                    + "</body></html>";
                sendResponse(out, 200, "OK", "text/html; charset=utf-8", null, mediaHtml.getBytes(StandardCharsets.UTF_8));
                return;
            }

            String html = new String(res.body, StandardCharsets.UTF_8);
            if (res.status >= 403 && html.length() < 1500) {
                String fallbackHtml = buildFallbackPage(res.finalUrl, "الموقع فرض حماية الوصول (" + res.status + ")");
                sendResponse(out, 200, "OK", "text/html; charset=utf-8", null, fallbackHtml.getBytes(StandardCharsets.UTF_8));
                return;
            }

            String rewritten = rewriteHtmlForGateway(html, res.finalUrl, darkMode);
            sendResponse(out, 200, "OK", "text/html; charset=utf-8", null, rewritten.getBytes(StandardCharsets.UTF_8));
        }

        private String getProxyBase() {
            return "http://127.0.0.1:" + port;
        }

        private String rewriteHlsManifest(String playlist, String baseUrl) {
            StringBuilder sb = new StringBuilder();
            String[] lines = playlist.split("\\r?\\n");
            for (String rawLine : lines) {
                String line = rawLine.trim();
                if (line.isEmpty()) {
                    sb.append("\n");
                    continue;
                }
                if (line.startsWith("#")) {
                    Pattern uriPat = Pattern.compile("URI=\"([^\"]+)\"");
                    Matcher m = uriPat.matcher(rawLine);
                    StringBuffer mb = new StringBuffer();
                    while (m.find()) {
                        String abs = resolveUrl(baseUrl, m.group(1));
                        String proxied = getProxyBase() + "/api/media?url=" + urlEncode(abs) + "&inline=1&unlock=1";
                        m.appendReplacement(mb, Matcher.quoteReplacement("URI=\"" + proxied + "\""));
                    }
                    m.appendTail(mb);
                    sb.append(mb).append("\n");
                } else {
                    String abs = resolveUrl(baseUrl, line);
                    sb.append(getProxyBase()).append("/api/media?url=").append(urlEncode(abs)).append("&inline=1&unlock=1\n");
                }
            }
            return sb.toString();
        }

        private String rewriteCssUrls(String css, String baseUrl) {
            Pattern pat = Pattern.compile("url\\(([^)]+)\\)", Pattern.CASE_INSENSITIVE);
            Matcher m = pat.matcher(css);
            StringBuffer sb = new StringBuffer();
            while (m.find()) {
                String inner = m.group(1).trim().replaceAll("^['\"]|['\"]$", "");
                if (inner.isEmpty() || inner.startsWith("data:") || inner.startsWith("blob:") || inner.startsWith("#") || inner.contains("/api/media?")) {
                    continue;
                }
                String abs = resolveUrl(baseUrl, inner);
                if (abs.startsWith("http://") || abs.startsWith("https://")) {
                    String rep = "url(\"" + getProxyBase() + "/api/media?url=" + urlEncode(abs) + "&inline=1&unlock=1\")";
                    m.appendReplacement(sb, Matcher.quoteReplacement(rep));
                }
            }
            m.appendTail(sb);
            return sb.toString();
        }

        private String rewriteHtmlForGateway(String html, String baseUrl, boolean darkMode) {
            String baseOrigin = getProxyBase();
            String cleaned = html
                .replaceAll("(?is)<meta[^>]+http-equiv=[\"'](?:Content-Security-Policy|X-Frame-Options)[\"'][^>]*>", "")
                .replaceAll("(?i)\\sintegrity=[\"'][^\"']*[\"']", "")
                .replaceAll("(?i)\\snonce=[\"'][^\"']*[\"']", "");

            // Rewrite stylesheet links to /api/asset
            cleaned = rewriteHtmlAttrUrls(cleaned, "link", "href", baseUrl, baseOrigin + "/api/asset?url=", "");
            // Rewrite img/video/source src and poster to /api/media
            cleaned = rewriteHtmlAttrUrls(cleaned, "img", "src", baseUrl, baseOrigin + "/api/media?url=", "&inline=1&unlock=1");
            cleaned = rewriteHtmlAttrUrls(cleaned, "img", "data-src", baseUrl, baseOrigin + "/api/media?url=", "&inline=1&unlock=1");
            cleaned = rewriteHtmlAttrUrls(cleaned, "source", "src", baseUrl, baseOrigin + "/api/media?url=", "&inline=1&unlock=1");
            cleaned = rewriteHtmlAttrUrls(cleaned, "video", "src", baseUrl, baseOrigin + "/api/media?url=", "&inline=1&unlock=1");
            cleaned = rewriteHtmlAttrUrls(cleaned, "video", "poster", baseUrl, baseOrigin + "/api/media?url=", "&inline=1&unlock=1");

            String headInject = "<base href=\"" + escapeAttr(baseUrl) + "\" />"
                + (darkMode
                    ? "<style id='alaghalab-dark-css'>html,body{background:#0b1120 !important;color:#e2e8f0 !important;}a{color:#38bdf8 !important;}</style>"
                    : "")
                + "<style id='alaghalab-adblock-css'>[data-alaghalab-ad-blocked='1']{display:none !important;}</style>";

            if (cleaned.matches("(?is).*<head[^>]*>.*")) {
                cleaned = cleaned.replaceFirst("(?is)(<head[^>]*>)", "$1\n" + Matcher.quoteReplacement(headInject));
            } else {
                cleaned = headInject + "\n" + cleaned;
            }

            String bridgeScript = buildClientBridgeScript(baseUrl, baseOrigin);
            if (cleaned.matches("(?is).*</body>.*")) {
                cleaned = cleaned.replaceFirst("(?is)(</body>)", Matcher.quoteReplacement(bridgeScript) + "\n$1");
            } else {
                cleaned = cleaned + "\n" + bridgeScript;
            }
            return cleaned;
        }

        private String rewriteHtmlAttrUrls(String html, String tag, String attr, String baseUrl, String prefix, String suffix) {
            Pattern p = Pattern.compile("(<" + tag + "\\b[^>]*\\b" + attr + "\\s*=\\s*)([\"'])([^\"']+)\\2", Pattern.CASE_INSENSITIVE);
            Matcher m = p.matcher(html);
            StringBuffer sb = new StringBuffer();
            while (m.find()) {
                String rawVal = m.group(3).trim();
                if (rawVal.isEmpty() || rawVal.startsWith("data:") || rawVal.startsWith("blob:") || rawVal.startsWith("#") || rawVal.contains("/api/")) {
                    continue;
                }
                String abs = resolveUrl(baseUrl, rawVal);
                if (abs.startsWith("http://") || abs.startsWith("https://")) {
                    String proxied = prefix + urlEncode(abs) + suffix;
                    m.appendReplacement(sb, Matcher.quoteReplacement(m.group(1) + m.group(2) + proxied + m.group(2)));
                }
            }
            m.appendTail(sb);
            return sb.toString();
        }

        private String buildClientBridgeScript(String baseUrl, String proxyOrigin) {
            return "<script>(function(){"
                + "var PROXY='" + proxyOrigin + "';"
                + "var BASE=" + JSONObject.quote(baseUrl) + ";"
                + "function toBrowse(u){return PROXY+'/api/browse?url='+encodeURIComponent(u)+'&view=mobile&unlock=1&safesearch=off&dark=1';}"
                + "document.addEventListener('click',function(e){"
                + "  var a=e.target&&e.target.closest?e.target.closest('a[href]'):null;"
                + "  if(!a)return;"
                + "  var h=a.getAttribute('href')||'';"
                + "  if(!h||h.indexOf('#')===0||h.indexOf('javascript:')===0)return;"
                + "  try{var abs=new URL(h,BASE).href;if(abs.indexOf('http')===0&&abs.indexOf(PROXY)!==0){e.preventDefault();location.href=toBrowse(abs);}}catch(err){}"
                + "},true);"
                + "function collectMeta(){"
                + "  try{"
                + "    var imgs=[],seenI={};document.querySelectorAll('img').forEach(function(el){var s=el.getAttribute('data-src')||el.src;if(!s||s.indexOf('data:')===0)return;try{var u=new URL(s,BASE);if(u.pathname==='/api/media'&&u.searchParams.get('url'))s=u.searchParams.get('url');}catch(x){}if(!seenI[s]&&imgs.length<40){seenI[s]=1;imgs.push({url:s,alt:el.alt||''});}});"
                + "    var vids=[],seenV={};document.querySelectorAll('video,video source').forEach(function(el){var s=el.src||el.getAttribute('src');if(!s)return;try{var u=new URL(s,BASE);if(u.pathname==='/api/media'&&u.searchParams.get('url'))s=u.searchParams.get('url');}catch(x){}if(!seenV[s]&&vids.length<25){seenV[s]=1;vids.push({url:s,title:document.title||''});}});"
                + "    window.parent&&window.parent.postMessage({type:'alaghalab-page-meta',url:BASE,title:document.title||BASE,images:imgs,videos:vids},'*');"
                + "  }catch(e){}"
                + "}"
                + "if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',collectMeta);else collectMeta();"
                + "setTimeout(collectMeta,1200);"
                + "})();</script>";
        }

        private String buildFallbackPage(String url, String reason) {
            String host = url;
            try {
                host = new URL(url).getHost();
            } catch (Exception ignored) {
            }
            String bingSearch = getProxyBase() + "/api/browse?url=" + urlEncode("https://www.bing.com/search?q=" + urlEncode(host) + "&adlt=off") + "&unlock=1&dark=1";
            String wikiSearch = getProxyBase() + "/api/browse?url=" + urlEncode("https://ar.wikipedia.org/w/index.php?search=" + urlEncode(host)) + "&unlock=1&dark=1";
            String retryUrl = getProxyBase() + "/api/browse?url=" + urlEncode(url) + "&unlock=1&dark=1";
            return "<!doctype html><html dir='rtl' lang='ar'><head><meta charset='utf-8'/><meta name='viewport' content='width=device-width,initial-scale=1'/>"
                + "<style>body{background:#090d16;color:#e2e8f0;font-family:system-ui,sans-serif;padding:24px;margin:0}a{display:inline-block;padding:10px 16px;border-radius:10px;background:#0284c7;color:#fff;text-decoration:none;margin:6px;font-weight:bold}</style>"
                + "</head><body><div style='max-width:560px;margin:40px auto;background:#0f172a;border:1px solid #1e293b;border-radius:16px;padding:20px'>"
                + "<h3 style='margin-top:0;color:#38bdf8'>بوابة التصفح المحلي — Alaghalab</h3>"
                + "<p style='color:#94a3b8;font-size:14px'>" + escapeHtml(reason) + "</p>"
                + "<p style='font-size:12px;color:#64748b;word-break:break-all' dir='ltr'>" + escapeHtml(url) + "</p>"
                + "<div><a href='" + retryUrl + "'>إعادة المحاولة</a>"
                + "<a href='" + bingSearch + "' style='background:#059669'>بحث Bing مباشر</a>"
                + "<a href='" + wikiSearch + "' style='background:#334155'>ويكيبيديا</a></div></div></body></html>";
        }

        private static class UpstreamResult {
            int status;
            String finalUrl;
            String contentType;
            byte[] body;
        }

        private Map<String, String> buildBrowserHeaders(String ua, String accept, String referer, String rangeHeader) {
            Map<String, String> h = new HashMap<>();
            h.put("User-Agent", ua);
            h.put("Accept", accept);
            h.put("Accept-Language", "ar-SA,ar;q=0.9,en-US;q=0.8,en;q=0.7");
            if (referer != null && !referer.isEmpty()) h.put("Referer", referer);
            if (rangeHeader != null && !rangeHeader.isEmpty()) h.put("Range", rangeHeader);
            return h;
        }

        private HttpURLConnection openFollowedConnection(String urlStr, String method, Map<String, String> headers, byte[] body, int timeoutMs, int maxRedirects) throws IOException {
            String currentUrl = urlStr;
            for (int i = 0; i <= maxRedirects; i++) {
                URL url = new URL(currentUrl);
                HttpURLConnection conn = (HttpURLConnection) url.openConnection();
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(timeoutMs);
                conn.setReadTimeout(timeoutMs);
                conn.setRequestMethod(method);
                if (headers != null) {
                    for (Map.Entry<String, String> entry : headers.entrySet()) {
                        conn.setRequestProperty(entry.getKey(), entry.getValue());
                    }
                }
                if (body != null && body.length > 0 && ("POST".equals(method) || "PUT".equals(method) || "PATCH".equals(method))) {
                    conn.setDoOutput(true);
                    try (OutputStream os = conn.getOutputStream()) {
                        os.write(body);
                    }
                }
                int code = conn.getResponseCode();
                if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                    String loc = conn.getHeaderField("Location");
                    conn.disconnect();
                    if (loc == null || loc.isEmpty()) {
                        return conn;
                    }
                    currentUrl = resolveUrl(currentUrl, loc);
                    if (isLoopbackHost(currentUrl)) {
                        throw new IOException("Blocked redirect to loopback");
                    }
                    if (code == 303) {
                        method = "GET";
                        body = null;
                    }
                    continue;
                }
                return conn;
            }
            throw new IOException("Too many redirects");
        }

        private UpstreamResult fetchUpstream(String urlStr, String method, Map<String, String> headers, byte[] body, int timeoutMs, int maxRedirects) throws IOException {
            HttpURLConnection conn = openFollowedConnection(urlStr, method, headers, body, timeoutMs, maxRedirects);
            try {
                UpstreamResult res = new UpstreamResult();
                res.status = conn.getResponseCode();
                res.finalUrl = conn.getURL().toString();
                res.contentType = conn.getContentType();
                res.body = readHttpBody(conn, res.status, 6 * 1024 * 1024);
                return res;
            } finally {
                conn.disconnect();
            }
        }

        private byte[] readHttpBody(HttpURLConnection conn, int status, int maxBytes) throws IOException {
            InputStream stream = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
            if (stream == null) return new byte[0];
            String ce = conn.getContentEncoding();
            if ("gzip".equalsIgnoreCase(ce)) stream = new GZIPInputStream(stream);
            else if ("deflate".equalsIgnoreCase(ce)) stream = new InflaterInputStream(stream);
            return readStreamLimited(stream, maxBytes);
        }

        private byte[] readStreamLimited(InputStream stream, int maxBytes) throws IOException {
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buf = new byte[16384];
            int total = 0;
            int read;
            while ((read = stream.read(buf)) != -1) {
                int toWrite = Math.min(read, maxBytes - total);
                if (toWrite > 0) {
                    bos.write(buf, 0, toWrite);
                    total += toWrite;
                }
                if (total >= maxBytes) break;
            }
            stream.close();
            return bos.toByteArray();
        }

        private void sendResponse(OutputStream out, int status, String reason, String contentType, Map<String, String> extraHeaders, byte[] body) throws IOException {
            StringBuilder hdr = new StringBuilder();
            hdr.append("HTTP/1.1 ").append(status).append(' ').append(reason).append("\r\n");
            hdr.append("Access-Control-Allow-Origin: *\r\n");
            hdr.append("Access-Control-Allow-Methods: GET, POST, PUT, PATCH, DELETE, OPTIONS\r\n");
            hdr.append("Access-Control-Allow-Headers: *\r\n");
            hdr.append("Access-Control-Allow-Private-Network: true\r\n");
            hdr.append("Cache-Control: no-store\r\n");
            if (contentType != null && !contentType.isEmpty()) {
                hdr.append("Content-Type: ").append(contentType).append("\r\n");
            }
            if (extraHeaders != null) {
                for (Map.Entry<String, String> e : extraHeaders.entrySet()) {
                    hdr.append(e.getKey()).append(": ").append(e.getValue()).append("\r\n");
                }
            }
            hdr.append("Content-Length: ").append(body.length).append("\r\n");
            hdr.append("Connection: close\r\n\r\n");
            out.write(hdr.toString().getBytes(StandardCharsets.US_ASCII));
            if (body.length > 0) out.write(body);
            out.flush();
        }

        private void streamResponse(OutputStream out, int status, String reason, String contentType, long contentLength, Map<String, String> extraHeaders, InputStream bodyStream) throws IOException {
            StringBuilder hdr = new StringBuilder();
            hdr.append("HTTP/1.1 ").append(status).append(' ').append(reason).append("\r\n");
            hdr.append("Access-Control-Allow-Origin: *\r\n");
            hdr.append("Access-Control-Allow-Methods: GET, POST, PUT, PATCH, DELETE, OPTIONS\r\n");
            hdr.append("Access-Control-Allow-Headers: *\r\n");
            hdr.append("Access-Control-Allow-Private-Network: true\r\n");
            if (contentType != null && !contentType.isEmpty()) {
                hdr.append("Content-Type: ").append(contentType).append("\r\n");
            }
            if (contentLength >= 0) {
                hdr.append("Content-Length: ").append(contentLength).append("\r\n");
            }
            if (extraHeaders != null) {
                for (Map.Entry<String, String> e : extraHeaders.entrySet()) {
                    hdr.append(e.getKey()).append(": ").append(e.getValue()).append("\r\n");
                }
            }
            hdr.append("Connection: close\r\n\r\n");
            out.write(hdr.toString().getBytes(StandardCharsets.US_ASCII));

            byte[] buf = new byte[32768];
            int n;
            while ((n = bodyStream.read(buf)) != -1) {
                out.write(buf, 0, n);
            }
            out.flush();
            bodyStream.close();
        }

        private boolean isLoopbackHost(String urlStr) {
            try {
                String h = new URL(urlStr).getHost().toLowerCase(Locale.US);
                return "127.0.0.1".equals(h) || "localhost".equals(h) || "::1".equals(h) || "0.0.0.0".equals(h);
            } catch (Exception e) {
                return true;
            }
        }

        private String resolveUrl(String baseUrl, String relative) {
            try {
                return new URL(new URL(baseUrl), relative).toString();
            } catch (Exception e) {
                return relative;
            }
        }

        private String urlEncode(String s) {
            try {
                return URLEncoder.encode(s, "UTF-8");
            } catch (Exception e) {
                return s;
            }
        }

        private String escapeJson(String s) {
            return s.replace("\\", "\\\\").replace("\"", "\\\"").replace("\n", "\\n").replace("\r", "");
        }

        private String escapeAttr(String s) {
            return s.replace("&", "&amp;").replace("\"", "&quot;").replace("<", "&lt;").replace(">", "&gt;");
        }

        private String escapeHtml(String s) {
            return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;");
        }

        private Map<String, String> parseQuery(String query) {
            Map<String, String> map = new HashMap<>();
            if (query == null || query.isEmpty()) return map;
            for (String pair : query.split("&")) {
                int idx = pair.indexOf('=');
                if (idx > 0) {
                    String rawK = pair.substring(0, idx);
                    String rawV = pair.substring(idx + 1);
                    try {
                        map.put(URLDecoder.decode(rawK, "UTF-8"), URLDecoder.decode(rawV, "UTF-8"));
                    } catch (Exception ignored) {
                        map.put(rawK, rawV);
                    }
                }
            }
            return map;
        }

        private String readLineAscii(InputStream in) throws IOException {
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            int b;
            while ((b = in.read()) != -1) {
                if (b == '\n') break;
                if (b != '\r') bos.write(b);
            }
            if (b == -1 && bos.size() == 0) return null;
            return bos.toString("ISO-8859-1");
        }

        private byte[] readExact(InputStream in, int len) throws IOException {
            byte[] buf = new byte[len];
            int off = 0;
            while (off < len) {
                int r = in.read(buf, off, len - off);
                if (r < 0) break;
                off += r;
            }
            if (off < len) {
                byte[] trimmed = new byte[off];
                System.arraycopy(buf, 0, trimmed, 0, off);
                return trimmed;
            }
            return buf;
        }
    }
}
