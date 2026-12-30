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
import android.webkit.RenderProcessGoneDetail;
import android.webkit.URLUtil;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.Toast;
import androidx.activity.OnBackPressedCallback;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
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
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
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
    private long lastBackPressMs = 0L;

    @Override
    public void onCreate(Bundle savedInstanceState) {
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
            String defaultUa = settings.getUserAgentString();
            if (defaultUa != null && defaultUa.contains("; wv")) {
                settings.setUserAgentString(defaultUa.replace("; wv", ""));
            }

            webView.addJavascriptInterface(new AndroidNativeBridge(this), "AlaghalabAndroid");

            // Safe WebViewClient: recover from renderer crashes and block hijack intents that kick users out of websites
            this.bridge.setWebViewClient(new BridgeWebViewClient(this.bridge) {
                @Override
                public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                    if (request != null && request.getUrl() != null) {
                        Uri uri = request.getUrl();
                        String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase(Locale.US) : "";
                        if ("intent".equals(scheme)
                            || "market".equals(scheme)
                            || "vnd.youtube".equals(scheme)
                            || "fb".equals(scheme)
                            || "fb-messenger".equals(scheme)
                            || "instagram".equals(scheme)
                            || "twitter".equals(scheme)
                            || "tiktok".equals(scheme)
                            || "musically".equals(scheme)
                            || "snapchat".equals(scheme)
                            || "tg".equals(scheme)
                            || "whatsapp".equals(scheme)
                            || "snssdk".equals(scheme)) {
                            runOnUiThread(() -> Toast.makeText(
                                getApplicationContext(),
                                "تم منع فتح تطبيق خارجي للحفاظ على بقائك داخل الموقع",
                                Toast.LENGTH_SHORT
                            ).show());
                            return true;
                        }
                        if (!"http".equals(scheme) && !"https".equals(scheme) && !"about".equals(scheme) && !"data".equals(scheme) && !"blob".equals(scheme)) {
                            return true;
                        }
                    }
                    return super.shouldOverrideUrlLoading(view, request);
                }

                @Override
                public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                    if (request != null && !request.isForMainFrame()) {
                        return;
                    }
                    super.onReceivedError(view, request, error);
                }

                @Override
                public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                    // Recover in-place instead of letting Android terminate the app
                    runOnUiThread(() -> {
                        try {
                            Toast.makeText(
                                getApplicationContext(),
                                "تمت إعادة تنشيط الصفحة بعد خطأ مؤقت",
                                Toast.LENGTH_SHORT
                            ).show();
                            if (view != null) {
                                view.reload();
                            }
                        } catch (Exception ignored) {
                        }
                    });
                    return true;
                }
            });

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
                if (bridge != null && bridge.getWebView() != null) {
                    WebView wv = bridge.getWebView();
                    wv.evaluateJavascript(
                        "(function(){try{return window.__alaghalabHandleBack?!!window.__alaghalabHandleBack():false;}catch(e){return false;}})()",
                        result -> {
                            if ("true".equals(result)) {
                                return;
                            }
                            if (wv.canGoBack()) {
                                wv.goBack();
                                return;
                            }
                            long now = System.currentTimeMillis();
                            if (now - lastBackPressMs < 2000L) {
                                lastBackPressMs = 0L;
                                setEnabled(false);
                                getOnBackPressedDispatcher().onBackPressed();
                                setEnabled(true);
                            } else {
                                lastBackPressMs = now;
                                Toast.makeText(
                                    getApplicationContext(),
                                    "اضغط تراجع مرة أخرى للخروج",
                                    Toast.LENGTH_SHORT
                                ).show();
                            }
                        }
                    );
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
    public void onResume() {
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
    public void onNewIntent(Intent intent) {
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
        private final ConcurrentHashMap<String, ConcurrentHashMap<String, String>> persistentCookieJar = new ConcurrentHashMap<>();
        private final Set<String> approvedCookieHosts = ConcurrentHashMap.newKeySet();

        LocalGatewayServer(Context context) {
            this.appContext = context.getApplicationContext();
            approvedCookieHosts.add("google.com");
            approvedCookieHosts.add("youtube.com");
            approvedCookieHosts.add("bing.com");
            approvedCookieHosts.add("duckduckgo.com");
            approvedCookieHosts.add("brave.com");
            approvedCookieHosts.add("yandex.com");
            approvedCookieHosts.add("wikipedia.org");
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
                } else if ("/api/cookies/approve".equals(path)) {
                    handleApproveCookies(out, method, reqBody);
                } else if ("/api/browse".equals(path)) {
                    handleBrowseProxy(out, method, params, reqHeaders, reqBody);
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
            int timeoutMs = 6000;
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
            String reqMethod = method != null ? method.toUpperCase(Locale.US) : "GET";
            if (!"GET".equals(reqMethod) && !"POST".equals(reqMethod) && !"PUT".equals(reqMethod)
                && !"PATCH".equals(reqMethod) && !"DELETE".equals(reqMethod) && !"HEAD".equals(reqMethod)) {
                sendResponse(out, 405, "Method Not Allowed", "application/json", null, "{\"error\":\"Method Not Allowed\"}".getBytes(StandardCharsets.UTF_8));
                return;
            }
            String ref = params.get("ref");
            String acceptHdr = reqHeaders.containsKey("accept") ? reqHeaders.get("accept") : "*/*";
            Map<String, String> headers = buildBrowserHeaders(MOBILE_UA, acceptHdr, ref, null);
            headers.put("Accept-Encoding", "gzip, deflate");
            String[] safeForward = new String[]{"content-type", "authorization", "x-csrf-token", "x-xsrf-token", "x-requested-with", "x-api-key", "range"};
            for (String hk : safeForward) {
                if (reqHeaders.containsKey(hk)) {
                    String hv = reqHeaders.get(hk);
                    if (hv != null && hv.length() <= 4096) {
                        headers.put(hk, hv.replace("\r", "").replace("\n", ""));
                    }
                }
            }
            boolean hasBody = ("POST".equals(reqMethod) || "PUT".equals(reqMethod) || "PATCH".equals(reqMethod) || "DELETE".equals(reqMethod))
                && reqBody != null && reqBody.length > 0;
            UpstreamResult res = fetchUpstream(targetUrl, reqMethod, headers, hasBody ? reqBody : null, 15000, 5);
            if (res.finalUrl != null && isLoopbackHost(res.finalUrl)) {
                sendResponse(out, 403, "Forbidden", "application/json", null, "{\"error\":\"Loopback blocked\"}".getBytes(StandardCharsets.UTF_8));
                return;
            }
            sendResponse(out, res.status, "OK", res.contentType != null ? res.contentType : "application/json", null, res.body);
        }

        private boolean isHostCookieApproved(String host) {
            if (host == null) return false;
            String h = host.trim().toLowerCase(Locale.US);
            if (approvedCookieHosts.contains(h)) return true;
            for (String ap : approvedCookieHosts) {
                if (h.equals(ap) || h.endsWith("." + ap)) return true;
            }
            return false;
        }

        private void approveCookieHost(String rawHost) {
            if (rawHost == null) return;
            String h = rawHost.trim().toLowerCase(Locale.US).replaceAll("^\\.+", "");
            if (h.isEmpty() || h.length() > 253 || !h.matches("[a-z0-9.-]+") || "localhost".equals(h) || "127.0.0.1".equals(h)) {
                return;
            }
            if (approvedCookieHosts.size() > 500) {
                approvedCookieHosts.clear();
                approvedCookieHosts.add("google.com");
                approvedCookieHosts.add("youtube.com");
                approvedCookieHosts.add("bing.com");
            }
            approvedCookieHosts.add(h);
            String[] parts = h.split("\\.");
            if (parts.length >= 2) {
                approvedCookieHosts.add(parts[parts.length - 2] + "." + parts[parts.length - 1]);
            }
        }

        private void handleApproveCookies(OutputStream out, String method, byte[] reqBody) throws IOException {
            String host = "";
            if ("POST".equals(method) && reqBody != null && reqBody.length > 0) {
                try {
                    JSONObject obj = new JSONObject(new String(reqBody, StandardCharsets.UTF_8));
                    host = obj.optString("host", "").trim();
                    if (host.isEmpty() && obj.has("url")) {
                        host = new URL(obj.optString("url")).getHost();
                    }
                } catch (Exception ignored) {
                }
            }
            if (host.isEmpty()) {
                sendResponse(out, 400, "Bad Request", "application/json; charset=utf-8", null, "{\"ok\":false,\"error\":\"Invalid host\"}".getBytes(StandardCharsets.UTF_8));
                return;
            }
            approveCookieHost(host);
            String json = "{\"ok\":true,\"host\":\"" + escapeJson(host.toLowerCase(Locale.US)) + "\"}";
            sendResponse(out, 200, "OK", "application/json; charset=utf-8", null, json.getBytes(StandardCharsets.UTF_8));
        }

        private String unwrapConsentRedirect(String rawUrl) {
            try {
                URL u = new URL(rawUrl);
                String h = u.getHost().toLowerCase(Locale.US);
                if (h.startsWith("consent.google.") || h.startsWith("consent.youtube.")) {
                    String q = u.getQuery();
                    if (q != null) {
                        Map<String, String> qp = parseQuery(q);
                        String cont = qp.get("continue");
                        if (cont != null && (cont.startsWith("http://") || cont.startsWith("https://"))) {
                            approveCookieHost(h.contains("youtube") ? "youtube.com" : "google.com");
                            return cont;
                        }
                    }
                }
            } catch (Exception ignored) {
            }
            return rawUrl;
        }

        private void storeSetCookieHeaders(URL url, HttpURLConnection conn) {
            if (url == null || conn == null) return;
            try {
                String reqHost = url.getHost().toLowerCase(Locale.US);
                Map<String, List<String>> hdrFields = conn.getHeaderFields();
                if (hdrFields == null) return;
                List<String> setCookies = new ArrayList<>();
                for (Map.Entry<String, List<String>> entry : hdrFields.entrySet()) {
                    if (entry.getKey() != null && "set-cookie".equalsIgnoreCase(entry.getKey()) && entry.getValue() != null) {
                        setCookies.addAll(entry.getValue());
                    }
                }
                if (setCookies.isEmpty()) return;
                CookieManager cm = CookieManager.getInstance();
                for (String raw : setCookies) {
                    if (raw == null || raw.trim().isEmpty()) continue;
                    String[] segments = raw.split(";");
                    String first = segments[0].trim();
                    int eq = first.indexOf('=');
                    if (eq <= 0) continue;
                    String name = first.substring(0, eq).trim();
                    String val = first.substring(eq + 1).trim();
                    if (name.isEmpty()) continue;
                    String targetHost = reqHost;
                    for (int i = 1; i < segments.length; i++) {
                        String seg = segments[i].trim();
                        if (seg.toLowerCase(Locale.US).startsWith("domain=")) {
                            String attrHost = seg.substring(7).trim().toLowerCase(Locale.US).replaceAll("^\\.+", "");
                            if (!attrHost.isEmpty() && attrHost.contains(".") && (reqHost.equals(attrHost) || reqHost.endsWith("." + attrHost))) {
                                targetHost = attrHost;
                            }
                            break;
                        }
                    }
                    if (persistentCookieJar.size() > 400 && !persistentCookieJar.containsKey(targetHost)) {
                        persistentCookieJar.clear();
                    }
                    ConcurrentHashMap<String, String> bucket = persistentCookieJar.computeIfAbsent(targetHost, k -> new ConcurrentHashMap<>());
                    if (bucket.size() < 60 || bucket.containsKey(name)) {
                        bucket.put(name, val);
                    }
                    if (cm != null) {
                        try {
                            cm.setCookie(url.toString(), raw);
                        } catch (Exception ignored) {
                        }
                    }
                }
            } catch (Exception ignored) {
            }
        }

        private String buildCookieHeaderForUrl(String urlStr, boolean autoAccept) {
            try {
                URL u = new URL(urlStr);
                String host = u.getHost().toLowerCase(Locale.US);
                StringBuilder sb = new StringBuilder();
                Set<String> seen = new java.util.HashSet<>();

                for (Map.Entry<String, ConcurrentHashMap<String, String>> entry : persistentCookieJar.entrySet()) {
                    String k = entry.getKey();
                    if (host.equals(k) || host.endsWith("." + k)) {
                        for (Map.Entry<String, String> ck : entry.getValue().entrySet()) {
                            if (seen.add(ck.getKey())) {
                                if (sb.length() > 0) sb.append("; ");
                                sb.append(ck.getKey()).append('=').append(ck.getValue());
                            }
                        }
                    }
                }

                boolean shouldConsent = autoAccept || isHostCookieApproved(host);
                List<String[]> defaults = new ArrayList<>();
                if (host.endsWith("google.com") || host.matches(".*\\.google\\.[a-z]{2,3}(\\.[a-z]{2})?$")) {
                    if (shouldConsent) {
                        defaults.add(new String[]{"CONSENT", "YES+cb.20210720-07-p0.en+FX+410"});
                        defaults.add(new String[]{"SOCS", "CAISHAgBEhJnd3NfMjAyNTAxMDctMF9SQzIaAmFyIAEaBgiA_MC2Bg"});
                    }
                    defaults.add(new String[]{"PREF", "f6=40000000&hl=ar"});
                } else if (host.endsWith("youtube.com") || host.endsWith("youtu.be")) {
                    if (shouldConsent) {
                        defaults.add(new String[]{"CONSENT", "YES+cb.20210720-07-p0.en+FX+410"});
                        defaults.add(new String[]{"SOCS", "CAISHAgBEhJnd3NfMjAyNTAxMDctMF9SQzIaAmFyIAEaBgiA_MC2Bg"});
                    }
                    defaults.add(new String[]{"PREF", "f2=8000000&hl=ar"});
                } else if (host.endsWith("bing.com")) {
                    defaults.add(new String[]{"SRCHHPGUSR", "ADLT=OFF&NRSLT=20&CW=412&CH=915&BRW=XW&BRH=MT&CC=GB"});
                    defaults.add(new String[]{"BCP", "AD=1&AL=1&SM=1"});
                    defaults.add(new String[]{"MSCC", "1"});
                    defaults.add(new String[]{"_UR", "MC=1"});
                    defaults.add(new String[]{"WLS", "C=1"});
                    defaults.add(new String[]{"SRCHUSR", "DOB=20250101&T=1767000000"});
                    defaults.add(new String[]{"_SS", "SID=1"});
                    defaults.add(new String[]{"_EDGE_S", "mkt=en-GB&F=1"});
                    defaults.add(new String[]{"_EDGE_CD", "u=en-GB"});
                    defaults.add(new String[]{"MUIDB", "1"});
                } else if (host.endsWith("instagram.com") && shouldConsent) {
                    defaults.add(new String[]{"ig_cb", "2"});
                    defaults.add(new String[]{"ig_nrcb", "1"});
                }
                if (shouldConsent) {
                    defaults.add(new String[]{"OptanonAlertBoxClosed", "2026-01-01T00:00:00.000Z"});
                    defaults.add(new String[]{"cookieconsent_status", "allow"});
                }
                for (String[] pair : defaults) {
                    if (seen.add(pair[0])) {
                        if (sb.length() > 0) sb.append("; ");
                        sb.append(pair[0]).append('=').append(pair[1]);
                    }
                }
                return sb.length() > 0 ? sb.toString() : null;
            } catch (Exception e) {
                return null;
            }
        }

        private void handleBrowseProxy(OutputStream out, String method, Map<String, String> params, Map<String, String> reqHeaders, byte[] reqBody) throws IOException {
            String targetUrl = params.get("url");
            if (targetUrl == null || targetUrl.trim().isEmpty()) {
                sendResponse(out, 400, "Bad Request", "text/html; charset=utf-8", null, "<h3>No URL provided</h3>".getBytes(StandardCharsets.UTF_8));
                return;
            }
            if (!targetUrl.startsWith("http://") && !targetUrl.startsWith("https://")) {
                targetUrl = "https://" + targetUrl;
            }
            if ("1".equals(params.get("approved")) || "auto".equals(params.get("cookieConsent"))) {
                try {
                    approveCookieHost(new URL(targetUrl).getHost());
                } catch (Exception ignored) {
                }
            }
            targetUrl = unwrapConsentRedirect(targetUrl);
            if (isLoopbackHost(targetUrl)) {
                sendResponse(out, 403, "Forbidden", "text/html; charset=utf-8", null, "<h3>Loopback access blocked</h3>".getBytes(StandardCharsets.UTF_8));
                return;
            }

            String viewMode = "desktop".equals(params.get("view")) ? "desktop" : "mobile";
            boolean darkMode = !"0".equals(params.get("dark"));
            String ua = "desktop".equals(viewMode) ? DESKTOP_UA : MOBILE_UA;
            String reqMethod = "POST".equals(method) ? "POST" : "GET";
            Map<String, String> headers = buildBrowserHeaders(ua, "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8", targetUrl, null);
            headers.put("Accept-Encoding", "gzip, deflate");
            if ("POST".equals(reqMethod)) {
                String ctReq = reqHeaders != null ? reqHeaders.get("content-type") : null;
                headers.put("Content-Type", (ctReq != null && !ctReq.isEmpty()) ? ctReq : "application/x-www-form-urlencoded");
            }

            UpstreamResult res;
            try {
                res = fetchUpstream(targetUrl, reqMethod, headers, "POST".equals(reqMethod) ? reqBody : null, 7000, 6);
            } catch (Exception e) {
                String[] diag = classifyNetworkError(e);
                String fallbackHtml = buildFallbackPage(targetUrl, diag[0], diag[1], diag[2], darkMode);
                sendResponse(out, 200, "OK", "text/html; charset=utf-8", null, fallbackHtml.getBytes(StandardCharsets.UTF_8));
                return;
            }

            String ct = res.contentType != null ? res.contentType.toLowerCase(Locale.US) : "";
            if (ct.startsWith("image/") || ct.startsWith("video/") || ct.startsWith("audio/") || ct.contains("application/pdf")) {
                String mediaBg = darkMode ? "#090d16" : "#ffffff";
                String mediaHtml = "<!doctype html><html><body style='margin:0;background:" + mediaBg + ";display:flex;align-items:center;justify-content:center;min-height:100vh'>"
                    + (ct.startsWith("image/")
                        ? "<img src='" + getProxyBase() + "/api/media?url=" + urlEncode(res.finalUrl) + "&inline=1' style='max-width:100%;max-height:100vh'/>"
                        : ct.startsWith("video/")
                        ? "<video src='" + getProxyBase() + "/api/media?url=" + urlEncode(res.finalUrl) + "&inline=1' controls autoplay playsinline style='max-width:100%;max-height:100vh'></video>"
                        : "<a href='" + getProxyBase() + "/api/media?url=" + urlEncode(res.finalUrl) + "&download=1' style='color:#1a73e8;font-family:sans-serif'>تنزيل الملف</a>")
                    + "</body></html>";
                sendResponse(out, 200, "OK", "text/html; charset=utf-8", null, mediaHtml.getBytes(StandardCharsets.UTF_8));
                return;
            }

            String html = new String(res.body, StandardCharsets.UTF_8);
            boolean isCfError = (res.status >= 520 && res.status <= 526)
                || html.contains("cf-error-details")
                || html.contains("Error code 520")
                || html.contains("Web server is returning an unknown error");

            boolean isBlockedOrChallenge = res.status == 401 || res.status == 403 || res.status == 406 || res.status == 429 || res.status == 451
                || html.contains("cf-challenge")
                || html.contains("Just a moment")
                || html.contains("Attention Required");

            if (isCfError || isBlockedOrChallenge || res.status == 502 || res.status == 503 || res.status == 504) {
                try {
                    String altUa = DESKTOP_UA.equals(ua) ? MOBILE_UA : DESKTOP_UA;
                    Map<String, String> retryHeaders = buildBrowserHeaders(altUa, "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8", targetUrl, null);
                    retryHeaders.put("Accept-Encoding", "gzip, deflate");
                    retryHeaders.put("Sec-Fetch-Site", "none");
                    retryHeaders.put("Upgrade-Insecure-Requests", "1");
                    UpstreamResult retryRes = fetchUpstream(targetUrl, "GET", retryHeaders, null, 7500, 6);
                    String retryHtml = new String(retryRes.body, StandardCharsets.UTF_8);
                    boolean retryIsCfErr = (retryRes.status >= 520 && retryRes.status <= 526)
                        || retryHtml.contains("cf-error-details")
                        || retryHtml.contains("Web server is returning an unknown error")
                        || retryHtml.contains("Just a moment");
                    if (!retryIsCfErr && retryRes.status < 400) {
                        res = retryRes;
                        html = retryHtml;
                        isCfError = false;
                        isBlockedOrChallenge = false;
                    }
                } catch (Exception ignored) {
                }
            }

            if (res.finalUrl != null && res.finalUrl.toLowerCase(Locale.US).contains("bing.com")
                    && (html.contains("strict Bing SafeSearch") || html.contains("البحث الآمن الصارم في Bing")
                    || html.contains("لا توجد نتائج لـ") || html.contains("There are no results for") || html.contains("class=\"b_no\""))) {
                try {
                    String sep = res.finalUrl.contains("?") ? "&" : "?";
                    String unfiltUrl = res.finalUrl.replaceAll("(?i)[&?](mkt|cc|setlang|adlt)=[^&]*", "") + sep + "adlt=off&mkt=en-GB&cc=GB&setlang=en";
                    Map<String, String> bingRetryHeaders = buildBrowserHeaders(MOBILE_UA, "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8", unfiltUrl, null);
                    bingRetryHeaders.put("Accept-Language", "en-GB,en;q=0.95");
                    bingRetryHeaders.put("Accept-Encoding", "gzip, deflate");
                    UpstreamResult unfiltRes = fetchUpstream(unfiltUrl, "GET", bingRetryHeaders, null, 7500, 6);
                    String unfiltHtml = new String(unfiltRes.body, StandardCharsets.UTF_8);
                    if (unfiltRes.status < 400 && !unfiltHtml.contains("class=\"b_no\"") && !unfiltHtml.contains("لا توجد نتائج لـ")) {
                        res = unfiltRes;
                        html = unfiltHtml;
                    }
                } catch (Exception ignored) {
                }
            }

            if (res.status == 404 || res.status == 410) {
                String fallbackHtml = buildFallbackPage(
                    res.finalUrl,
                    "http_not_found",
                    "الصفحة غير موجودة (" + res.status + ")",
                    "أرجع الخادم رمز HTTP " + res.status + " — هذا يعني أن الرابط مفقود أو محذوف، وليس حظراً أو مشكلة في الشبكة.",
                    darkMode
                );
                sendResponse(out, 200, "OK", "text/html; charset=utf-8", null, fallbackHtml.getBytes(StandardCharsets.UTF_8));
                return;
            }
            if (isBlockedOrChallenge && (res.status >= 400 || html.length() < 35000)) {
                String fallbackHtml = buildFallbackPage(
                    res.finalUrl,
                    "access_blocked",
                    "الموقع فرض حماية الوصول (" + res.status + ")",
                    "رفض الخادم الطلب برمز HTTP " + res.status + " (جدار حماية Cloudflare أو حظر إقليمي). تمت إعادة المحاولة تلقائياً بملف تصفح بديل. يمكنك تجربة البحث عن بدائل مباشرة أو إعادة المحاولة.",
                    darkMode
                );
                sendResponse(out, 200, "OK", "text/html; charset=utf-8", null, fallbackHtml.getBytes(StandardCharsets.UTF_8));
                return;
            }
            if (isCfError || (res.status >= 500 && html.length() < 12000)) {
                String fallbackHtml = buildFallbackPage(
                    res.finalUrl,
                    "server_error",
                    "خادم الموقع غير مستجيب مؤقتاً (" + res.status + ")",
                    "أرجع خادم الموقع نفسه خطأ Cloudflare / HTTP " + res.status + ". تمت إعادة المحاولة تلقائياً بملف تصفح بديل. يمكنك المحاولة مجدداً أو البحث عن بدائل مباشرة.",
                    darkMode
                );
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
                .replaceAll("(?is)<meta[^>]+http-equiv=[\"']?(?:Content-Security-Policy|X-Frame-Options|refresh)[\"']?[^>]*>", "")
                .replaceAll("(?is)<meta[^>]+content=[\"'][^\"']*url\\s*=[^\"']*[\"'][^>]*http-equiv=[\"']?refresh[\"']?[^>]*>", "")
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

            String inputGuardCss = darkMode
                ? "<style id='alaghalab-input-guard-css'>"
                    + "html,body{max-width:100vw !important;overflow-x:hidden !important;box-sizing:border-box;}"
                    + "input[type='text'],input[type='search'],input[type='url'],input:not([type]),textarea,[contenteditable='true'],"
                    + "input[type='text']:focus,input[type='search']:focus,input[type='url']:focus,input:not([type]):focus,textarea:focus,[contenteditable='true']:focus,"
                    + "#sb_form_q,.b_searchbox,#sb_form_q:focus,.b_searchbox:focus{"
                    + "color:#f8fafc !important;-webkit-text-fill-color:#f8fafc !important;opacity:1 !important;caret-color:#38bdf8 !important;}"
                    + "#sb_form,.b_searchboxForm,.sbox{display:flex !important;align-items:center !important;max-width:calc(100vw - 24px) !important;width:min(640px,calc(100vw - 24px)) !important;min-height:48px !important;margin-left:auto !important;margin-right:auto !important;background:#1e293b !important;border:1px solid #334155 !important;border-radius:24px !important;box-sizing:border-box !important;}"
                    + "#b_header{overflow:visible !important;}#sw_as{z-index:9999 !important;}"
                    + "[role='dialog'],[aria-modal='true'],dialog[open]{max-width:min(96vw,680px) !important;max-height:94vh !important;overflow-y:auto !important;box-sizing:border-box !important;}"
                    + "#sb_form_q,.b_searchbox{flex:1 1 auto !important;min-width:0 !important;min-height:44px !important;font-size:16px !important;background:transparent !important;border:none !important;box-shadow:none !important;unicode-bidi:plaintext !important;}"
                    + "input::placeholder,textarea::placeholder,#sb_form_q::placeholder,.b_searchbox::placeholder{color:#94a3b8 !important;-webkit-text-fill-color:#94a3b8 !important;opacity:1 !important;}"
                    + "</style>"
                : "<style id='alaghalab-input-guard-css'>"
                    + "html,body{max-width:100vw !important;overflow-x:hidden !important;box-sizing:border-box;}"
                    + "input[type='text'],input[type='search'],input[type='url'],input:not([type]),textarea,[contenteditable='true'],"
                    + "input[type='text']:focus,input[type='search']:focus,input[type='url']:focus,input:not([type]):focus,textarea:focus,[contenteditable='true']:focus,"
                    + "#sb_form_q,.b_searchbox,#sb_form_q:focus,.b_searchbox:focus{"
                    + "color:#111111 !important;-webkit-text-fill-color:#111111 !important;opacity:1 !important;caret-color:#1a73e8 !important;}"
                    + "#sb_form,.b_searchboxForm,.sbox{display:flex !important;align-items:center !important;max-width:calc(100vw - 24px) !important;width:min(640px,calc(100vw - 24px)) !important;min-height:48px !important;margin-left:auto !important;margin-right:auto !important;border-radius:24px !important;box-sizing:border-box !important;}"
                    + "#b_header{overflow:visible !important;}#sw_as{z-index:9999 !important;}"
                    + "[role='dialog'],[aria-modal='true'],dialog[open]{max-width:min(96vw,680px) !important;max-height:94vh !important;overflow-y:auto !important;box-sizing:border-box !important;}"
                    + "#sb_form_q,.b_searchbox{flex:1 1 auto !important;min-width:0 !important;min-height:44px !important;font-size:16px !important;background:transparent !important;border:none !important;box-shadow:none !important;unicode-bidi:plaintext !important;}"
                    + "input::placeholder,textarea::placeholder,#sb_form_q::placeholder,.b_searchbox::placeholder{color:#6b7280 !important;-webkit-text-fill-color:#6b7280 !important;opacity:1 !important;}"
                    + "</style>";

            String headInject = "<base href=\"" + escapeAttr(baseUrl) + "\" />"
                + (darkMode
                    ? "<style id='alaghalab-dark-css'>html,body{background:#0b1120 !important;color:#e2e8f0 !important;}body,div,p,li,dt,dd,blockquote,td,th,h1,h2,h3,h4,h5,h6{color:#e2e8f0 !important;}[role='alert'],[aria-live='assertive']{background:#450a0a !important;color:#fecaca !important;border-color:#dc2626 !important;}[role='alert'] *{color:#fecaca !important;}a{color:#38bdf8 !important;}</style>"
                    : "<style id='alaghalab-light-css'>html,body{background:#ffffff;color:#111111;}</style>")
                + inputGuardCss
                + "<style id='alaghalab-media-clear-css'>"
                + "img,video,picture,source,canvas,figure,figure img,a img,[role='img']{filter:none !important;-webkit-filter:none !important;backdrop-filter:none !important;-webkit-backdrop-filter:none !important;opacity:1 !important;mix-blend-mode:normal !important;}"
                + "[class*='blur'],[class*='blurred'],[class*='nsfw'],[class*='sensitive'],[class*='spoiler'],[class*='censor'],[data-blur],[style*='blur(']{filter:none !important;-webkit-filter:none !important;backdrop-filter:none !important;-webkit-backdrop-filter:none !important;}"
                + ".nsfw-overlay,.blur-overlay,.sensitive-overlay,.spoiler-overlay,.censor-overlay{display:none !important;opacity:0 !important;pointer-events:none !important;}"
                + "</style>"
                + "<style id='alaghalab-adblock-css'>"
                + "[data-alaghalab-ad-blocked='1'],[data-alaghalab-dismissed='1'],#bnp_container,#bnp_cookie_banner,#bnp_overlay,#bnp_ttc_div,.bnp_banner,[id^='bnp_'],[class^='bnp_'],"
                + "#onetrust-consent-sdk,#onetrust-banner-sdk,#CybotCookiebotDialog,.fc-consent-root,#qc-cmp2-container"
                + "{display:none !important;visibility:hidden !important;pointer-events:none !important;opacity:0 !important;width:0 !important;height:0 !important;overflow:hidden !important;}"
                + "</style>";

            if (cleaned.matches("(?is).*<head[^>]*>.*")) {
                cleaned = cleaned.replaceFirst("(?is)(<head[^>]*>)", "$1\n" + Matcher.quoteReplacement(headInject));
            } else {
                cleaned = headInject + "\n" + cleaned;
            }

            String bridgeScript = buildClientBridgeScript(baseUrl, baseOrigin, darkMode);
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

        private String buildClientBridgeScript(String baseUrl, String proxyOrigin, boolean darkMode) {
            String darkParam = darkMode ? "1" : "0";
            String fgColor = darkMode ? "#f8fafc" : "#111111";
            String caretColor = darkMode ? "#38bdf8" : "#1a73e8";
            return "<script>(function(){"
                + "var PROXY='" + proxyOrigin + "';"
                + "var BASE=" + JSONObject.quote(baseUrl) + ";"
                + "var DARK='" + darkParam + "';"
                + "var FG='" + fgColor + "';"
                + "var CARET='" + caretColor + "';"
                + "function enforceInputVisibility(el){"
                + "  if(!el||!el.style)return;"
                + "  var t=(el.tagName||'').toLowerCase();"
                + "  if(t==='input'||t==='textarea'||el.isContentEditable){"
                + "    el.style.setProperty('color',FG,'important');"
                + "    el.style.setProperty('-webkit-text-fill-color',FG,'important');"
                + "    el.style.setProperty('opacity','1','important');"
                + "    el.style.setProperty('caret-color',CARET,'important');"
                + "    if(!el.getAttribute('dir'))el.setAttribute('dir','auto');"
                + "  }"
                + "}"
                + "function isAuthDialogEl(el){try{if(!el||!el.closest)return false;var b=el.closest('[role=\"dialog\"],[aria-modal=\"true\"],dialog,form,[class*=\"modal\"],[class*=\"login\"],[class*=\"signup\"],[class*=\"auth\"]');if(!b)return false;if(b.querySelector('input[type=\"password\"],input[type=\"email\"],input[name*=\"password\" i],input[name*=\"username\" i],input[name*=\"login\" i]'))return true;var t=(b.textContent||'').slice(0,600);return /(تسجيل الدخول|إنشاء حساب|كلمة المرور|sign in|log in|sign up|create account)/i.test(t)&&!/(ملفات تعريف الارتباط|ملفات الارتباط|cookie|cookies)/i.test(t);}catch(e){}return false;}"
                + "function hideOverlayEl(n){if(!n||!n.style||n===document.body||n===document.documentElement)return false;if(n.getAttribute('data-alaghalab-dismissed')==='1')return false;try{if(n.tagName==='DIALOG'&&typeof n.close==='function'){try{n.close();}catch(x){}}n.setAttribute('data-alaghalab-dismissed','1');n.setAttribute('aria-hidden','true');n.style.setProperty('display','none','important');n.style.setProperty('visibility','hidden','important');n.style.setProperty('opacity','0','important');n.style.setProperty('pointer-events','none','important');return true;}catch(e){return false;}}"
                + "function dismissBlockingOverlaysNow(){"
                + "  var cnt=0;"
                + "  try{"
                + "    var vw=window.innerWidth||document.documentElement.clientWidth||380,vh=window.innerHeight||document.documentElement.clientHeight||640;"
                + "    var sel='[role=\"dialog\"],[aria-modal=\"true\"],dialog[open],#bnp_container,#onetrust-consent-sdk,#onetrust-banner-sdk,#CybotCookiebotDialog,.fc-consent-root,#qc-cmp2-container,[class*=\"backdrop\" i],[class*=\"overlay\" i],[class*=\"age-gate\" i],[class*=\"cookie\" i][class*=\"modal\" i],[class*=\"consent\" i][class*=\"modal\" i],[id*=\"cookie\" i],[id*=\"consent\" i]';"
                + "    var list=document.querySelectorAll(sel);"
                + "    for(var i=0;i<list.length;i++){var el=list[i];if(!el||el.tagName==='HEADER'||el.tagName==='NAV'||el.tagName==='MAIN')continue;var st=window.getComputedStyle?window.getComputedStyle(el):null;if(st&&st.display==='none')continue;if(hideOverlayEl(el))cnt++;}"
                + "    var cands=document.querySelectorAll('div,section,aside');"
                + "    for(var j=0;j<cands.length&&j<800;j++){var c=cands[j];if(!c||c.id==='root'||c.id==='app'||c.getAttribute('data-alaghalab-dismissed')==='1')continue;var cs=window.getComputedStyle?window.getComputedStyle(c):null;if(!cs||cs.display==='none'||(cs.position!=='fixed'&&cs.position!=='sticky'))continue;var zi=parseInt(cs.zIndex||'0',10)||0;if(zi<9)continue;var r=c.getBoundingClientRect();if(r.width<80||r.height<70)continue;var hs=((c.id||'')+' '+(typeof c.className==='string'?c.className:'')).toLowerCase();if(r.top<=24&&r.height<=96&&!/(cookie|consent|popup|modal|gate|promo|banner)/i.test(hs))continue;if(c.querySelector('video')&&!/(modal|popup|cookie|consent|overlay|gate)/i.test(hs))continue;if((r.width>=vw*0.6&&r.height>=vh*0.45)||(r.width>=vw*0.4&&r.height>=vh*0.2&&/(modal|popup|dialog|consent|cookie|overlay|backdrop|gate|blocker)/i.test(hs))){if(hideOverlayEl(c))cnt++;}}"
                + "    var w=[document.documentElement,document.body,document.getElementById('root'),document.getElementById('app')];"
                + "    for(var k=0;k<w.length;k++){if(w[k]&&w[k].style){w[k].removeAttribute('inert');w[k].style.removeProperty('overflow');w[k].style.removeProperty('overflow-y');w[k].style.removeProperty('position');w[k].style.removeProperty('filter');w[k].style.removeProperty('pointer-events');if(w[k].classList)w[k].classList.remove('modal-open','overflow-hidden','no-scroll','bnp_no_scroll');}}"
                + "  }catch(e){}"
                + "  return cnt;"
                + "}"
                + "var CONSENT_DONE=false;"
                + "function approveCookieHostLocally(h){if(!h)return;try{var arr=JSON.parse(localStorage.getItem('alaghalab_cookie_approved_v1')||'[]');if(!Array.isArray(arr))arr=[];if(arr.indexOf(h)===-1){arr.push(h);localStorage.setItem('alaghalab_cookie_approved_v1',JSON.stringify(arr.slice(-200)));}}catch(e){}try{fetch(PROXY+'/api/cookies/approve',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({host:h})}).catch(function(){});}catch(e){}try{window.parent&&window.parent.postMessage({type:'alaghalab-cookie-approved',host:h},'*');}catch(e){}}"
                + "function tryAutoAcceptCookies(){"
                + "  if(CONSENT_DONE)return;"
                + "  var h='';try{h=new URL(BASE).hostname.toLowerCase();}catch(e){}"
                + "  if(!h)return;"
                + "  try{"
                + "    var lk='alaghalab_cc_ts_'+h+'_'+(location.pathname||'');var pt=Number(sessionStorage.getItem(lk)||'0');"
                + "    if(pt&&(Date.now()-pt)<12000)return;"
                + "    var tgt=null;"
                + "    var gIn=document.querySelector('form[action*=\"consent.google.com/save\"] input[name=\"set_aps\"][value=\"true\"],form[action*=\"consent.youtube.com/save\"] input[name=\"set_aps\"][value=\"true\"]');"
                + "    if(gIn&&gIn.form)tgt=gIn.form.querySelector('button[type=\"submit\"],input[type=\"submit\"],button');"
                + "    if(!tgt){var ds=['#L2AGLb','#onetrust-accept-btn-handler','#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll','.fc-cta-consent','#bnp_btn_accept','a#bnp_btn_accept','.bnp_btn_accept','.msccBannerV2 .cc_b_ok','[data-cookiebanner=\"accept_button\"]'];for(var k=0;k<ds.length;k++){var c=document.querySelector(ds[k]);if(c&&c.offsetParent!==null&&!isAuthDialogEl(c)){tgt=c;break;}}}"
                + "    if(!tgt){var btns=document.querySelectorAll('button,[role=\"button\"],input[type=\"submit\"],input[type=\"button\"]');var re=/^(قبول الكل|قبول جميع ملفات تعريف الارتباط|السماح بكل ملفات تعريف الارتباط|السماح بجميع ملفات تعريف الارتباط|accept all|accept all cookies|allow all|allow all cookies|i agree|accept cookies|accept & continue|ik ga akkoord|alles accepteren)$/i;for(var q=0;q<btns.length;q++){var b2=btns[q];if(!b2||b2.offsetParent===null||isAuthDialogEl(b2))continue;var t2=(b2.textContent||b2.value||b2.getAttribute('aria-label')||'').replace(/\\s+/g,' ').trim();if(re.test(t2)){tgt=b2;break;}}}"
                + "    if(tgt){CONSENT_DONE=true;sessionStorage.setItem(lk,String(Date.now()));var cr=tgt.closest?tgt.closest('[role=\"dialog\"],[aria-modal=\"true\"],dialog,[class*=\"cookie\" i],[class*=\"consent\" i],[class*=\"modal\" i]'):null;approveCookieHostLocally(h);tgt.click();if(cr&&!isAuthDialogEl(cr)){setTimeout(function(){try{if(cr&&cr.offsetParent!==null&&/(cookie|cookies|consent|الارتباط)/i.test(cr.textContent||'')){hideOverlayEl(cr);}}catch(e){}},3200);}}"
                + "  }catch(e){}"
                + "}"
                + "function purgeBannersAndEnhance(){"
                + "  try{"
                + "    tryAutoAcceptCookies();"
                + "    var b=document.querySelectorAll('#bnp_container,#bnp_cookie_banner,#bnp_overlay,#bnp_ttc_div,.bnp_banner,.msccBannerV2,#msccBannerV2,.b_cookie_banner,[id^=\"bnp_\"],#onetrust-consent-sdk,#onetrust-banner-sdk,#CybotCookiebotDialog,.fc-consent-root');"
                + "    for(var i=0;i<b.length;i++){b[i].style.setProperty('display','none','important');b[i].style.setProperty('pointer-events','none','important');}"
                + "    if(document.body&&document.body.classList)document.body.classList.remove('bnp_no_scroll');"
                + "    if(document.documentElement&&document.documentElement.classList)document.documentElement.classList.remove('bnp_no_scroll');"
                + "    var qs=document.querySelectorAll('#sb_form_q,.b_searchbox,input[name=\"q\"],textarea[name=\"q\"]');"
                + "    for(var j=0;j<qs.length;j++){var q=qs[j];q.setAttribute('dir','auto');q.setAttribute('autocomplete','off');q.setAttribute('spellcheck','false');q.setAttribute('enterkeyhint','search');enforceInputVisibility(q);}"
                + "    var md=document.querySelectorAll('img,video,picture,canvas,[style*=\"blur(\"],[class*=\"blur\"],[class*=\"nsfw\"],[class*=\"sensitive\"],[data-blur]');"
                + "    for(var m=0;m<md.length;m++){var el=md[m];if(!el||!el.style)continue;if(el.tagName==='IMG'||el.tagName==='VIDEO'||el.tagName==='PICTURE'||el.tagName==='CANVAS'){el.style.setProperty('filter','none','important');el.style.setProperty('-webkit-filter','none','important');el.style.setProperty('opacity','1','important');el.style.setProperty('visibility','visible','important');}else{el.style.setProperty('filter','none','important');el.style.setProperty('backdrop-filter','none','important');el.style.setProperty('-webkit-backdrop-filter','none','important');}}"
                + "  }catch(e){}"
                + "}"
                + "purgeBannersAndEnhance();"
                + "if(document.readyState==='loading'){document.addEventListener('DOMContentLoaded',purgeBannersAndEnhance,{once:true});}"
                + "if(typeof MutationObserver!=='undefined'){try{var bo=new MutationObserver(purgeBannersAndEnhance);bo.observe(document.documentElement,{childList:true,subtree:true});setTimeout(function(){try{bo.disconnect();}catch(e){}},15000);}catch(e){}}"
                + "document.addEventListener('focusin',function(e){enforceInputVisibility(e.target);},true);"
                + "document.addEventListener('compositionstart',function(e){var el=e.target;if(el){el.dataset.alaghalabComposing='1';enforceInputVisibility(el);}},true);"
                + "document.addEventListener('compositionend',function(e){var el=e.target;if(el){el.dataset.alaghalabComposing='0';enforceInputVisibility(el);}},true);"
                + "function toBrowse(u){return PROXY+'/api/browse?url='+encodeURIComponent(u)+'&view=mobile&unlock=1&safesearch=off&approved=1&dark='+DARK;}"
                + "function isProxiedUrl(u){try{var pu=new URL(u,location.href);return pu.origin===PROXY&&pu.pathname.indexOf('/api/')===0;}catch(e){return false;}}"
                + "function navInFrame(abs){"
                + "  try{window.parent&&window.parent.postMessage({type:'alaghalab-navigate',url:abs},'*');}catch(x){}"
                + "  location.href=toBrowse(abs);"
                + "}"
                + "var BLK_HDR={'host':1,'origin':1,'referer':1,'cookie':1,'connection':1,'content-length':1,'accept-encoding':1,'user-agent':1,'sec-fetch-site':1,'sec-fetch-mode':1,'sec-fetch-dest':1};"
                + "function cleanHdrs(rh){if(!rh)return undefined;var o={};try{if(typeof Headers!=='undefined'&&rh instanceof Headers){rh.forEach(function(v,k){if(!BLK_HDR[k.toLowerCase()])o[k]=v;});return o;}if(typeof rh==='object'){Object.keys(rh).forEach(function(k){if(!BLK_HDR[k.toLowerCase()])o[k]=rh[k];});return o;}}catch(e){}return undefined;}"
                + "function xhrUrl(u){return PROXY+'/api/xhr?url='+encodeURIComponent(u)+'&ref='+encodeURIComponent(BASE);}"
                + "try{"
                + "  if(typeof window.fetch==='function'){var oF=window.fetch.bind(window);window.fetch=function(inp,init){try{var isR=typeof Request!=='undefined'&&inp instanceof Request;var ru=typeof inp==='string'?inp:(inp&&inp.url?inp.url:'');if(ru&&ru.indexOf('data:')!==0&&ru.indexOf('blob:')!==0&&!isProxiedUrl(ru)){var au=new URL(ru,BASE).href;if(au.indexOf('http')===0){var ni=init?Object.assign({},init):{};if(isR){if(!ni.method&&inp.method)ni.method=inp.method;if(!ni.headers&&inp.headers)ni.headers=inp.headers;if(ni.headers)ni.headers=cleanHdrs(ni.headers);delete ni.integrity;delete ni.mode;if(ni.body===undefined&&inp.method&&inp.method!=='GET'&&inp.method!=='HEAD'){return inp.clone().arrayBuffer().then(function(ab){if(ab&&ab.byteLength>0)ni.body=ab;return oF(xhrUrl(au),ni);}).catch(function(){return oF(xhrUrl(au),ni);});}}else{if(ni.headers)ni.headers=cleanHdrs(ni.headers);delete ni.integrity;delete ni.mode;}return oF(xhrUrl(au),ni);}}}catch(e){}return oF(inp,init);};}"
                + "  if(typeof navigator!=='undefined'&&typeof navigator.sendBeacon==='function'){var oSb=navigator.sendBeacon.bind(navigator);navigator.sendBeacon=function(u,d){try{if(typeof u==='string'&&u&&!isProxiedUrl(u)){var au=new URL(u,BASE).href;if(au.indexOf('http')===0)return oSb(xhrUrl(au),d);}}catch(e){}return oSb(u,d);};}"
                + "  if(typeof XMLHttpRequest!=='undefined'&&XMLHttpRequest.prototype){var oXo=XMLHttpRequest.prototype.open,oXs=XMLHttpRequest.prototype.setRequestHeader;XMLHttpRequest.prototype.open=function(m,u){var a=Array.prototype.slice.call(arguments);try{if(typeof u==='string'&&u&&u.indexOf('data:')!==0&&u.indexOf('blob:')!==0&&!isProxiedUrl(u)){var au=new URL(u,BASE).href;if(au.indexOf('http')===0)a[1]=xhrUrl(au);}}catch(e){}return oXo.apply(this,a);};if(oXs){XMLHttpRequest.prototype.setRequestHeader=function(k,v){if(k&&BLK_HDR[String(k).toLowerCase()])return;return oXs.call(this,k,v);};}}"
                + "}catch(e){}"
                + "var POPUPS={};"
                + "try{"
                + "  var pPid='';try{pPid=new URL(location.href).searchParams.get('popupId')||'';}catch(e){}"
                + "  if(pPid&&window.parent){try{window.close=function(){window.parent.postMessage({type:'alaghalab-close-popup',popupId:pPid},'*');};if(!window.opener){window.opener={closed:false,location:{href:BASE},focus:function(){},blur:function(){},postMessage:function(pl){window.parent.postMessage({type:'alaghalab-popup-opener-message',popupId:pPid,payload:pl,origin:BASE},'*');}};}}catch(e){}}"
                + "}catch(e){}"
                + "window.addEventListener('message',function(ev){var d=ev&&ev.data;if(!d||typeof d!=='object')return;if(d.type==='alaghalab-dismiss-overlays'){var c=dismissBlockingOverlaysNow();try{window.parent&&window.parent.postMessage({type:'alaghalab-overlays-dismissed',count:c},'*');}catch(e){}}else if(d.type==='alaghalab-popup-closed'&&d.popupId&&POPUPS[d.popupId]){POPUPS[d.popupId].closed=true;}else if(d.type==='alaghalab-popup-relay-message'){try{window.dispatchEvent(new MessageEvent('message',{data:d.payload,origin:d.origin||BASE}));}catch(e){}}});"
                + "try{"
                + "  window.onbeforeunload=null;"
                + "  Object.defineProperty(window,'onbeforeunload',{configurable:true,get:function(){return null;},set:function(){}});"
                + "}catch(err){}"
                + "try{"
                + "  window.open=function(u,n){"
                + "    var pid='pop_'+Date.now()+'_'+Math.random().toString(36).slice(2,6);"
                + "    var abs='';try{if(u&&u!=='about:blank')abs=new URL(u,BASE).href;}catch(e){}"
                + "    var buf='',st={closed:false,name:n||'',focus:function(){},blur:function(){},close:function(){st.closed=true;try{window.parent&&window.parent.postMessage({type:'alaghalab-close-popup',popupId:pid},'*');}catch(e){}},postMessage:function(pl){try{window.parent&&window.parent.postMessage({type:'alaghalab-popup-send-message',popupId:pid,payload:pl,origin:BASE},'*');}catch(e){}},document:{open:function(){buf='';},write:function(h){buf+=String(h||'');},writeln:function(h){buf+=String(h||'')+'\\n';},close:function(){try{window.parent&&window.parent.postMessage({type:'alaghalab-open-popup',popupId:pid,html:buf,url:abs},'*');}catch(e){}}},location:{href:abs||'about:blank',assign:function(nu){try{var na=new URL(nu,BASE).href;st.location.href=na;window.parent&&window.parent.postMessage({type:'alaghalab-open-popup',popupId:pid,url:na},'*');}catch(e){}},replace:function(nu){st.location.assign(nu);}}};"
                + "    POPUPS[pid]=st;"
                + "    if(abs&&abs.indexOf('http')===0){try{window.parent&&window.parent.postMessage({type:'alaghalab-open-popup',popupId:pid,url:abs,title:n||abs},'*');}catch(e){}}"
                + "    return st;"
                + "  };"
                + "}catch(err){}"
                + "try{"
                + "  var oPs=history.pushState.bind(history),oRs=history.replaceState.bind(history);"
                + "  function syncH(fn,st,ti,url){var args=[st,ti||''];if(url!==undefined&&url!==null){try{var res=new URL(String(url),BASE);BASE=res.href;if(res.origin===new URL(BASE).origin)args.push(toBrowse(res.href));window.parent&&window.parent.postMessage({type:'alaghalab-spa-url',url:res.href,title:document.title||''},'*');}catch(e){}}return fn.apply(history,args);}"
                + "  history.pushState=function(s,t,u){return syncH(oPs,s,t,u);};"
                + "  history.replaceState=function(s,t,u){return syncH(oRs,s,t,u);};"
                + "}catch(e){}"
                + "document.addEventListener('click',function(e){"
                + "  if(e.defaultPrevented)return;"
                + "  var a=e.target&&e.target.closest?e.target.closest('a[href]'):null;"
                + "  if(!a)return;"
                + "  var h=a.getAttribute('href')||'';"
                + "  if(!h||h.indexOf('#')===0||h.indexOf('javascript:')===0||h.indexOf('mailto:')===0||h.indexOf('tel:')===0)return;"
                + "  try{"
                + "    var abs=new URL(h,BASE).href;"
                + "    if(abs.split('#')[0]===BASE.split('#')[0]&&abs.indexOf('#')!==-1)return;"
                + "    if(abs.indexOf('http')===0&&abs.indexOf(PROXY)!==0){"
                + "      e.preventDefault();"
                + "      a.removeAttribute('target');"
                + "      navInFrame(abs);"
                + "    }"
                + "  }catch(err){}"
                + "},false);"
                + "document.addEventListener('submit',function(e){"
                + "  if(e.defaultPrevented)return;"
                + "  var f=e.target;"
                + "  if(!f||!f.tagName||f.tagName.toLowerCase()!=='form'||f.getAttribute('data-alaghalab-px')==='1')return;"
                + "  var m=(f.getAttribute('method')||'get').toLowerCase();"
                + "  var rawAct=f.getAttribute('action')||BASE;"
                + "  try{"
                + "    var actUrl=new URL(rawAct,BASE);"
                + "    if(actUrl.protocol.indexOf('http')!==0||actUrl.href.indexOf(PROXY)===0)return;"
                + "    var fd=new FormData(f);"
                + "    if(e.submitter&&e.submitter.name){try{fd.append(e.submitter.name,e.submitter.value||'');}catch(sx){}}"
                + "    if(m==='get'){"
                + "      var rep={};fd.forEach(function(v,k){if(typeof v==='string'){if(!rep[k]){rep[k]=1;actUrl.searchParams.set(k,v);}else{actUrl.searchParams.append(k,v);}}});"
                + "      e.preventDefault();"
                + "      navInFrame(actUrl.href);"
                + "    }else if(m==='post'){"
                + "      e.preventDefault();"
                + "      try{window.parent&&window.parent.postMessage({type:'alaghalab-navigate',url:actUrl.href},'*');}catch(x){}"
                + "      var tf=document.createElement('form');tf.method='POST';tf.action=toBrowse(actUrl.href)+'&nocache=1';tf.setAttribute('data-alaghalab-px','1');tf.style.display='none';"
                + "      fd.forEach(function(v,k){if(typeof v==='string'){var ip=document.createElement('input');ip.type='hidden';ip.name=k;ip.value=v;tf.appendChild(ip);}});"
                + "      (document.body||document.documentElement).appendChild(tf);tf.submit();"
                + "    }"
                + "  }catch(err){}"
                + "},false);"
                + "function collectMeta(){"
                + "  try{"
                + "    document.querySelectorAll('input[type=\"text\"],input[type=\"search\"],input:not([type]),textarea,[contenteditable=\"true\"]').forEach(enforceInputVisibility);"
                + "    var imgs=[],seenI={};document.querySelectorAll('img').forEach(function(el){var s=el.getAttribute('data-src')||el.src;if(!s||s.indexOf('data:')===0)return;try{var u=new URL(s,BASE);if(u.pathname==='/api/media'&&u.searchParams.get('url'))s=u.searchParams.get('url');}catch(x){}if(!seenI[s]&&imgs.length<40){seenI[s]=1;imgs.push({url:s,alt:el.alt||''});}});"
                + "    var vids=[],seenV={};document.querySelectorAll('video,video source').forEach(function(el){var s=el.src||el.getAttribute('src');if(!s)return;try{var u=new URL(s,BASE);if(u.pathname==='/api/media'&&u.searchParams.get('url'))s=u.searchParams.get('url');}catch(x){}if(!seenV[s]&&vids.length<25){seenV[s]=1;vids.push({url:s,title:document.title||''});}});"
                + "    window.parent&&window.parent.postMessage({type:'alaghalab-loaded',url:BASE,title:document.title||BASE},'*');"
                + "    window.parent&&window.parent.postMessage({type:'alaghalab-page-meta',url:BASE,title:document.title||BASE,images:imgs,videos:vids},'*');"
                + "    var host='';try{host=new URL(BASE).hostname;}catch(x){}"
                + "    var bodyTxt=((document.body&&document.body.innerText)||'').toLowerCase();"
                + "    if(host&&(/disable your ad\\s?blocker|turn off ad\\s?block|detected an ad\\s?blocker|إيقاف مانع الإعلانات|تعطيل مانع الإعلانات/.test(bodyTxt))){"
                + "      window.parent&&window.parent.postMessage({type:'alaghalab-adblock-detected',host:host},'*');"
                + "    }"
                + "  }catch(e){}"
                + "}"
                + "if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',collectMeta);else collectMeta();"
                + "setTimeout(collectMeta,1200);"
                + "})();</script>";
        }

        private String[] classifyNetworkError(Exception e) {
            String msg = e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName();
            if (e instanceof java.net.UnknownHostException) {
                return new String[]{
                    "dns_error",
                    "تعذر ترجمة اسم النطاق (DNS)",
                    "فشل الوصول إلى عنوان الخادم. تحقّق من الاتصال أو فعّل DNS-over-HTTPS من إعدادات الشبكة. (" + msg + ")"
                };
            }
            if (e instanceof java.net.SocketTimeoutException) {
                return new String[]{
                    "timeout",
                    "انتهت مهلة الاتصال بالخادم",
                    "استغرق الموقع وقتاً أطول من الحد المسموح (7 ثوانٍ). يمكنك إعادة المحاولة أو التبديل لمحرك بحث بديل. (" + msg + ")"
                };
            }
            if (e instanceof javax.net.ssl.SSLException) {
                return new String[]{
                    "ssl_error",
                    "مشكلة في شهادة الأمان المشفر (TLS/SSL)",
                    "تعذر إنشاء قناة HTTPS موثوقة مع هذا النطاق. (" + msg + ")"
                };
            }
            return new String[]{
                "network_error",
                "تعذر الاتصال الشبكي بالموقع",
                "تعذر فتح اتصال مباشر بالخادم: " + msg
            };
        }

        private String buildFallbackPage(String url, String kind, String title, String reason, boolean darkMode) {
            String host = url;
            try {
                host = new URL(url).getHost();
            } catch (Exception ignored) {
            }
            String darkFlag = darkMode ? "1" : "0";
            String bingSearch = getProxyBase() + "/api/browse?url=" + urlEncode("https://www.bing.com/search?q=" + urlEncode(host) + "&adlt=off") + "&unlock=1&dark=" + darkFlag;
            String wikiSearch = getProxyBase() + "/api/browse?url=" + urlEncode("https://ar.wikipedia.org/w/index.php?search=" + urlEncode(host)) + "&unlock=1&dark=" + darkFlag;
            String retryUrl = getProxyBase() + "/api/browse?url=" + urlEncode(url) + "&unlock=1&dark=" + darkFlag;

            String badgeColor = "http_not_found".equals(kind) ? "#f59e0b"
                : ("dns_error".equals(kind) || "timeout".equals(kind)) ? "#0284c7"
                : "#ef4444";
            String bg = darkMode ? "#090d16" : "#ffffff";
            String cardBg = darkMode ? "#0f172a" : "#f8f9fa";
            String border = darkMode ? "#1e293b" : "#e8eaed";
            String fg = darkMode ? "#e2e8f0" : "#111111";
            String muted = darkMode ? "#94a3b8" : "#5f6368";

            return "<!doctype html><html dir='rtl' lang='ar'><head><meta charset='utf-8'/><meta name='viewport' content='width=device-width,initial-scale=1'/>"
                + "<style>body{background:" + bg + ";color:" + fg + ";font-family:system-ui,sans-serif;padding:24px;margin:0}a{display:inline-block;padding:10px 16px;border-radius:10px;background:#1a73e8;color:#fff;text-decoration:none;margin:6px 4px;font-weight:bold;font-size:13px}</style>"
                + "</head><body><div style='max-width:560px;margin:36px auto;background:" + cardBg + ";border:1px solid " + border + ";border-radius:16px;padding:20px'>"
                + "<span style='display:inline-block;padding:3px 10px;border-radius:999px;background:" + badgeColor + ";color:#fff;font-size:11px;font-weight:bold;margin-bottom:10px'>" + escapeHtml(kind) + "</span>"
                + "<h3 style='margin:0 0 8px 0;color:" + fg + "'>" + escapeHtml(title) + "</h3>"
                + "<p style='color:" + muted + ";font-size:14px;line-height:1.6'>" + escapeHtml(reason) + "</p>"
                + "<p style='font-size:12px;color:" + muted + ";word-break:break-all' dir='ltr'>" + escapeHtml(url) + "</p>"
                + "<div style='margin-top:12px'><a href='" + retryUrl + "'>إعادة المحاولة</a>"
                + "<a href='" + bingSearch + "' style='background:#059669'>بحث Bing مباشر</a>"
                + "<a href='" + wikiSearch + "' style='background:#475569'>ويكيبيديا</a></div></div></body></html>";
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
            String currentUrl = unwrapConsentRedirect(urlStr);
            for (int i = 0; i <= maxRedirects; i++) {
                URL url = new URL(currentUrl);
                HttpURLConnection conn = (HttpURLConnection) url.openConnection();
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(timeoutMs);
                conn.setReadTimeout(timeoutMs);
                conn.setRequestMethod(method);
                boolean hasExplicitCookie = false;
                if (headers != null) {
                    for (Map.Entry<String, String> entry : headers.entrySet()) {
                        conn.setRequestProperty(entry.getKey(), entry.getValue());
                        if ("cookie".equalsIgnoreCase(entry.getKey())) hasExplicitCookie = true;
                    }
                }
                if (!hasExplicitCookie) {
                    String jarCookie = buildCookieHeaderForUrl(currentUrl, true);
                    if (jarCookie != null && !jarCookie.isEmpty()) {
                        conn.setRequestProperty("Cookie", jarCookie);
                    }
                }
                if (body != null && body.length > 0 && ("POST".equals(method) || "PUT".equals(method) || "PATCH".equals(method))) {
                    conn.setDoOutput(true);
                    try (OutputStream os = conn.getOutputStream()) {
                        os.write(body);
                    }
                }
                int code = conn.getResponseCode();
                storeSetCookieHeaders(url, conn);
                if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                    String loc = conn.getHeaderField("Location");
                    conn.disconnect();
                    if (loc == null || loc.isEmpty()) {
                        return conn;
                    }
                    String nextResolved = unwrapConsentRedirect(resolveUrl(currentUrl, loc));
                    if (!nextResolved.equals(currentUrl)) {
                        currentUrl = nextResolved;
                    } else {
                        currentUrl = resolveUrl(currentUrl, loc);
                    }
                    if (isLoopbackHost(currentUrl)) {
                        throw new IOException("Blocked redirect to loopback");
                    }
                    if (code == 301 || code == 302 || code == 303) {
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
