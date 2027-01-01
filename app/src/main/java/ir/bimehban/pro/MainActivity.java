package ir.bimehban.pro;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.Dialog;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.os.Build;
import android.os.Environment;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.URLUtil;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.graphics.Bitmap;
import android.graphics.Insets;
import android.view.View;
import android.view.WindowInsets;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.Toast;

public class MainActivity extends Activity {
    private static final String APP_URL = "https://striran.github.io/BimehBan-Android/";
    private static final String APP_HOST = "striran.github.io";
    private static final int FILE_CHOOSER_REQUEST = 7401;
    private static final int SMS_GATEWAY_PERMISSION_REQUEST = 7402;

    private WebView webView;
    private ValueCallback<Uri[]> filePathCallback;
    private Dialog popupDialog;
    private WebView popupWebView;

    @Override public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        getWindow().setStatusBarColor(0xFF070D16);
        getWindow().setNavigationBarColor(0xFF070D16);
        if (Build.VERSION.SDK_INT >= 29) getWindow().setNavigationBarContrastEnforced(false);
        FrameLayout shell = new FrameLayout(this);
        shell.setBackgroundColor(0xFF070D16);
        shell.setFitsSystemWindows(false);
        webView = createWebView(false);
        shell.addView(webView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(shell);
        applySystemBarInsets(shell, webView);
        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState);
        } else {
            webView.loadUrl(APP_URL);
        }
        if (!SmsGatewaySecureStore.read(this).isEmpty()
                && checkSelfPermission(Manifest.permission.SEND_SMS) == PackageManager.PERMISSION_GRANTED) {
            startSmsGatewayService();
        }
    }

    private void applySystemBarInsets(View root, WebView content) {
        root.setOnApplyWindowInsetsListener((view, insets) -> {
            int left;
            int top;
            int right;
            int bottom;
            if (Build.VERSION.SDK_INT >= 30) {
                Insets bars = insets.getInsets(
                        WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                left = bars.left;
                top = bars.top;
                right = bars.right;
                bottom = bars.bottom;
            } else {
                left = insets.getSystemWindowInsetLeft();
                top = insets.getSystemWindowInsetTop();
                right = insets.getSystemWindowInsetRight();
                bottom = insets.getSystemWindowInsetBottom();
            }
            content.setPadding(left, top, right, bottom);
            return insets;
        });
        root.requestApplyInsets();
    }

    private WebView createWebView(boolean popup) {
        WebView view = new WebView(this);
        WebSettings s = view.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setLoadsImagesAutomatically(true);
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        s.setSupportMultipleWindows(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        view.setBackgroundColor(0xFF070D16);
        view.addJavascriptInterface(new NativeBridge(view), "BimehBanNative");
        view.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest request) {
                return handleUrl(v, request.getUrl());
            }
            @Override public boolean shouldOverrideUrlLoading(WebView v, String url) {
                return handleUrl(v, Uri.parse(url));
            }
            @Override public void onPageFinished(WebView v, String url) {
                super.onPageFinished(v, url);
                v.evaluateJavascript("(function(){try{window.print=function(){if(window.BimehBanNative)window.BimehBanNative.print();};}catch(e){}})();", null);
            }
            @Override public void onReceivedError(WebView v, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) {
                    Toast.makeText(MainActivity.this, "اتصال به برنامه برقرار نشد؛ اینترنت یا VPN را بررسی و دوباره تلاش کنید.", Toast.LENGTH_LONG).show();
                }
            }
        });
        view.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (filePathCallback != null) filePathCallback.onReceiveValue(null);
                filePathCallback = callback;
                Intent intent;
                try {
                    intent = params.createIntent();
                } catch (Exception e) {
                    intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    intent.setType("*/*");
                }
                try {
                    startActivityForResult(intent, FILE_CHOOSER_REQUEST);
                    return true;
                } catch (ActivityNotFoundException e) {
                    filePathCallback = null;
                    Toast.makeText(MainActivity.this, "برنامه انتخاب فایل در گوشی پیدا نشد.", Toast.LENGTH_LONG).show();
                    return false;
                }
            }
            @Override public boolean onCreateWindow(WebView parent, boolean isDialog, boolean isUserGesture, android.os.Message resultMsg) {
                openPopup(resultMsg);
                return true;
            }
            @Override public void onCloseWindow(WebView window) {
                closePopup();
            }
        });
        view.setDownloadListener((url, userAgent, contentDisposition, mimeType, contentLength) -> downloadFile(url, userAgent, contentDisposition, mimeType));
        return view;
    }


    private void requestSmsGatewayPermissions() {
        java.util.ArrayList<String> missing = new java.util.ArrayList<>();
        if (checkSelfPermission(Manifest.permission.SEND_SMS) != PackageManager.PERMISSION_GRANTED) {
            missing.add(Manifest.permission.SEND_SMS);
        }
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            missing.add(Manifest.permission.POST_NOTIFICATIONS);
        }
        if (!missing.isEmpty()) {
            requestPermissions(missing.toArray(new String[0]), SMS_GATEWAY_PERMISSION_REQUEST);
        } else {
            startSmsGatewayService();
        }
    }

    private void startSmsGatewayService() {
        if (SmsGatewaySecureStore.read(this).isEmpty()) return;
        if (checkSelfPermission(Manifest.permission.SEND_SMS) != PackageManager.PERMISSION_GRANTED) return;
        Intent service = new Intent(this, SmsGatewayService.class);
        if (Build.VERSION.SDK_INT >= 26) startForegroundService(service);
        else startService(service);
    }

    private void stopSmsGatewayService(boolean clearToken) {
        if (clearToken) SmsGatewaySecureStore.clear(this);
        stopService(new Intent(this, SmsGatewayService.class));
    }

    @Override public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == SMS_GATEWAY_PERMISSION_REQUEST) {
            if (checkSelfPermission(Manifest.permission.SEND_SMS) == PackageManager.PERMISSION_GRANTED) {
                startSmsGatewayService();
                Toast.makeText(this, "درگاه پیامک فعال شد؛ گوشی را روشن و متصل به اینترنت نگه دارید.", Toast.LENGTH_LONG).show();
            } else {
                Toast.makeText(this, "بدون مجوز ارسال پیامک، گوشی نمی‌تواند درگاه ارسال باشد.", Toast.LENGTH_LONG).show();
            }
        }
    }

    private boolean handleUrl(WebView view, Uri uri) {
        String scheme = uri.getScheme() == null ? "" : uri.getScheme();
        String host = uri.getHost() == null ? "" : uri.getHost();
        if ((scheme.equals("https") || scheme.equals("http")) && host.equals(APP_HOST)) return false;
        if (scheme.equals("about") || scheme.equals("blob") || scheme.equals("data")) return false;
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, uri);
            startActivity(intent);
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, "برای بازکردن این پیوند برنامه‌ای پیدا نشد.", Toast.LENGTH_SHORT).show();
        }
        if (view == popupWebView) closePopup();
        return true;
    }

    private void openPopup(android.os.Message resultMsg) {
        android.webkit.WebView.WebViewTransport transport = (android.webkit.WebView.WebViewTransport) resultMsg.obj;
        closePopup();
        popupWebView = createWebView(true);
        popupDialog = new Dialog(this);
        popupDialog.setContentView(popupWebView);
        popupDialog.getWindow().setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
        popupDialog.setOnDismissListener(d -> {
            if (popupWebView != null) {
                popupWebView.destroy();
                popupWebView = null;
            }
        });
        popupDialog.show();
        popupDialog.getWindow().setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
        transport.setWebView(popupWebView);
        resultMsg.sendToTarget();
    }

    private void closePopup() {
        if (popupDialog != null && popupDialog.isShowing()) popupDialog.dismiss();
        popupDialog = null;
        popupWebView = null;
    }

    private void downloadFile(String url, String userAgent, String disposition, String mimeType) {
        try {
            DownloadManager.Request request = new DownloadManager.Request(Uri.parse(url));
            request.setMimeType(mimeType);
            request.addRequestHeader("User-Agent", userAgent);
            String cookie = CookieManager.getInstance().getCookie(url);
            if (cookie != null) request.addRequestHeader("Cookie", cookie);
            request.setTitle("بیمه‌بان پرو");
            request.setDescription("در حال دریافت فایل");
            request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, URLUtil.guessFileName(url, disposition, mimeType));
            DownloadManager manager = (DownloadManager) getSystemService(DOWNLOAD_SERVICE);
            manager.enqueue(request);
            Toast.makeText(this, "دانلود فایل آغاز شد.", Toast.LENGTH_SHORT).show();
        } catch (Exception e) {
            Toast.makeText(this, "دانلود فایل انجام نشد.", Toast.LENGTH_LONG).show();
        }
    }

    private class NativeBridge {
        private final WebView source;
        NativeBridge(WebView source) { this.source = source; }
        @JavascriptInterface public boolean configureSmsGateway(String token) {
            try {
                Uri current = Uri.parse(source.getUrl() == null ? "" : source.getUrl());
                if (!APP_HOST.equals(current.getHost()) || token == null || !token.matches("[a-fA-F0-9]{64}")) return false;
                SmsGatewaySecureStore.save(MainActivity.this, token);
                runOnUiThread(() -> requestSmsGatewayPermissions());
                return true;
            } catch (Exception e) {
                return false;
            }
        }
        @JavascriptInterface public void stopSmsGateway() {
            runOnUiThread(() -> stopSmsGatewayService(true));
        }
        @JavascriptInterface public void print() {
            runOnUiThread(() -> {
                try {
                    PrintManager manager = (PrintManager) getSystemService(PRINT_SERVICE);
                    String name = "BimehBan-" + System.currentTimeMillis();
                    manager.print(name, source.createPrintDocumentAdapter(name), new PrintAttributes.Builder().build());
                } catch (Exception e) {
                    Toast.makeText(MainActivity.this, "امکان آماده‌سازی چاپ وجود ندارد.", Toast.LENGTH_LONG).show();
                }
            });
        }
    }

    @Override protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == FILE_CHOOSER_REQUEST && filePathCallback != null) {
            Uri[] results = WebChromeClient.FileChooserParams.parseResult(resultCode, data);
            filePathCallback.onReceiveValue(results);
            filePathCallback = null;
        }
    }

    @Override protected void onSaveInstanceState(Bundle outState) {
        if (webView != null) webView.saveState(outState);
        super.onSaveInstanceState(outState);
    }

    @Override public void onBackPressed() {
        if (popupDialog != null && popupDialog.isShowing()) { closePopup(); return; }
        if (webView != null && webView.canGoBack()) webView.goBack();
        else super.onBackPressed();
    }

    @Override protected void onDestroy() {
        if (filePathCallback != null) filePathCallback.onReceiveValue(null);
        if (webView != null) { webView.stopLoading(); webView.destroy(); }
        super.onDestroy();
    }
}
