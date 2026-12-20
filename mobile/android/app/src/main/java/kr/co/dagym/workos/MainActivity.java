package kr.co.dagym.workos;

import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.webkit.CookieManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.URLUtil;
import android.widget.Toast;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // 1.1.3: 웹이 이 빌드의 네이티브 기능(알림창 버튼 등)을 묻는 플러그인 — super.onCreate 전에 등록
        registerPlugin(WorkinNativePlugin.class);
        super.onCreate(savedInstanceState);
        // 서버가 보내는 FCM 알림 채널(work)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel("work", "업무 알림", NotificationManager.IMPORTANCE_HIGH);
            ch.setDescription("업무 배정·멘션·마감·검토·일정 변경 알림");
            getSystemService(NotificationManager.class).createNotificationChannel(ch);
        }
        // 카카오톡 공유 등 앱 호출 주소(intent://, kakaolink://, kakaotalk://)는 웹뷰가 못 여니 기기 앱으로 넘긴다.
        getBridge().setWebViewClient(new BridgeWebViewClient(getBridge()) {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (openExternalScheme(request.getUrl().toString())) return true;
                return super.shouldOverrideUrlLoading(view, request);
            }
        });
        // 웹의 내려받기 링크(/api/... 엑셀·CSV·문서)를 기기 '다운로드' 폴더로 받는다.
        // 로그인 쿠키를 같이 보내야 서버가 파일을 준다. blob:/data: 주소는 웹 쪽에서 처리.
        getBridge().getWebView().setDownloadListener((url, userAgent, contentDisposition, mimeType, contentLength) -> {
            if (url == null || !(url.startsWith("http://") || url.startsWith("https://"))) return;
            try {
                // 대표 12/21(File.bin): 기기 기본 짐작(guessFileName)은 한글 이름 머리(filename*=UTF-8''…)를 못 읽어 'file.bin' 이 됐다 — 먼저 직접 읽는다
                String name = dispositionName(contentDisposition);
                if (name == null) name = URLUtil.guessFileName(url, contentDisposition, mimeType);
                DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
                String cookie = CookieManager.getInstance().getCookie(url);
                if (cookie != null) req.addRequestHeader("Cookie", cookie);
                req.addRequestHeader("User-Agent", userAgent);
                req.setMimeType(mimeType);
                req.setTitle(name);
                req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
                ((DownloadManager) getSystemService(DOWNLOAD_SERVICE)).enqueue(req);
                Toast.makeText(this, "내려받는 중: " + name, Toast.LENGTH_SHORT).show();
            } catch (Exception e) {
                Toast.makeText(this, "내려받기에 실패했습니다", Toast.LENGTH_SHORT).show();
            }
        });
    }

    /** Content-Disposition 의 filename*=UTF-8''<퍼센트 인코딩>(RFC 6266) → 파일 이름. 없거나 못 읽으면 null(기기 기본 짐작으로) */
    static String dispositionName(String cd) {
        if (cd == null) return null;
        java.util.regex.Matcher m = java.util.regex.Pattern.compile("filename\\*\\s*=\\s*(?:UTF-8|utf-8)''([^;]+)").matcher(cd);
        if (!m.find()) return null;
        try {
            String n = java.net.URLDecoder.decode(m.group(1).trim().replace("+", "%2B"), "UTF-8").replaceAll("[\\\\/:*?\"<>|\\r\\n]", "_").trim();
            return n.isEmpty() ? null : n;
        } catch (Exception e) {
            return null;
        }
    }

    /** intent:// · kakaolink:// · kakaotalk:// · market:// 을 기기 앱으로 연다. 앱이 없으면 Play 스토어(또는 fallback 주소). */
    private boolean openExternalScheme(String url) {
        if (url == null) return false;
        try {
            if (url.startsWith("intent:")) {
                Intent i = Intent.parseUri(url, Intent.URI_INTENT_SCHEME);
                i.addCategory(Intent.CATEGORY_BROWSABLE);
                i.setComponent(null);
                i.setSelector(null);
                try {
                    startActivity(i);
                } catch (ActivityNotFoundException e) {
                    String fallback = i.getStringExtra("browser_fallback_url");
                    if (fallback != null) startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(fallback)));
                    else if (i.getPackage() != null) openStore(i.getPackage());
                }
                return true;
            }
            if (url.startsWith("kakaolink:") || url.startsWith("kakaotalk:") || url.startsWith("kakaokompassauth:") || url.startsWith("market:")) {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
                } catch (ActivityNotFoundException e) {
                    openStore("com.kakao.talk");
                }
                return true;
            }
        } catch (Exception e) {
            Toast.makeText(this, "앱을 열 수 없습니다", Toast.LENGTH_SHORT).show();
            return true;
        }
        return false;
    }

    private void openStore(String pkg) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=" + pkg)));
        } catch (ActivityNotFoundException e) {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("https://play.google.com/store/apps/details?id=" + pkg)));
        }
    }
}
