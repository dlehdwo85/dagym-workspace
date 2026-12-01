'use client';
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';

// 네이티브 플러그인은 앱(mobile/)에 설치되어 있고, 웹 번들에는 프록시만 둔다
type L = (e: any) => void;
interface AppPlugin { addListener(ev: string, fn: L): Promise<PluginListenerHandle>; exitApp(): Promise<void>; getLaunchUrl(): Promise<{ url: string } | undefined> }
interface FcmPlugin { addListener(ev: string, fn: L): Promise<PluginListenerHandle>; requestPermissions(): Promise<{ receive: string }>; checkPermissions(): Promise<{ receive: string }>; getToken(): Promise<{ token: string }>; removeDeliveredNotifications(o: { notifications: { id: string }[] }): Promise<void> }
const App = registerPlugin<AppPlugin>('App');
// 로컬 10/19(대표) 앱 생체 인증 잠금: @aparajita/capacitor-biometric-auth(네이티브 이름 BiometricAuthNative). 앱에 설치되지 않았으면 기능을 숨긴다
interface BioPlugin { checkBiometry(): Promise<{ isAvailable: boolean; biometryType: number; reason?: string }>; authenticate(o: { reason?: string; cancelTitle?: string; allowDeviceCredential?: boolean; androidTitle?: string }): Promise<void> }
const BiometricAuth = registerPlugin<BioPlugin>('BiometricAuthNative');
export const bioAvailable = async () => { if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable('BiometricAuthNative')) return false; try { return (await BiometricAuth.checkBiometry()).isAvailable; } catch { return false; } };
/** 지문·얼굴(또는 기기 잠금 번호)로 확인 — 성공 true */
export async function bioAuthenticate(reason = '워크인 잠금 해제') {
  try { await BiometricAuth.authenticate({ reason, cancelTitle: '취소', allowDeviceCredential: true, androidTitle: '워크인' }); return true; } catch { return false; }
}
export const BIO_KEY = 'wos_bio_lock';
export const onAppActive = (fn: () => void) => { if (!Capacitor.isNativePlatform()) return; App.addListener('appStateChange', ({ isActive }: any) => { if (isActive) fn(); }); };
const FirebaseMessaging = registerPlugin<FcmPlugin>('FirebaseMessaging');
interface LocalPlugin {
  addListener(ev: string, fn: L): Promise<PluginListenerHandle>;
  checkPermissions(): Promise<{ display: string }>;
  getPending(): Promise<{ notifications: { id: number }[] }>;
  cancel(o: { notifications: { id: number }[] }): Promise<void>;
  schedule(o: { notifications: any[] }): Promise<unknown>;
  createChannel(c: { id: string; name: string; description?: string; importance?: number; visibility?: number; vibration?: boolean; sound?: string }): Promise<void>;
  registerActionTypes(o: { types: { id: string; actions: { id: string; title: string; destructive?: boolean; foreground?: boolean; input?: boolean; inputButtonTitle?: string; inputPlaceholder?: string }[] }[] }): Promise<void>;
  removeDeliveredNotifications(o: { notifications: any[] }): Promise<void>;
}
const LocalNotifications = registerPlugin<LocalPlugin>('LocalNotifications');
// 앱 1.1.3 네이티브(로컬 f10f7337): 이 앱이 할 수 있는 일(caps) — 옛 앱(1.1.2 이하)에는 플러그인이 없어 []
type NativeAlarm = { id: number; at: number; title: string; body: string; link: string; kind?: string; entityId?: string; key?: string; snoozeMinutes?: number; snooze?: boolean };
interface WorkinNativePlugin {
  getInfo(): Promise<{ platform?: string; caps?: string[] }>;
  // #447 전체화면 알람('android-fullscreen-alarm-1'): 알람시계로 예약 → 잠금 화면 위 [해제][n분 뒤][열기], 결과는 앱이 POST /api/reminders/alarm
  setAlarms(o: { alarms: NativeAlarm[] }): Promise<{ scheduled: number }>;
  addAlarm(o: NativeAlarm): Promise<void>;
  settleAlarm(o: { entityId: string }): Promise<void>;
  alarmStatus(): Promise<{ fullScreen: boolean; exact: boolean; count: number }>;
  openAlarmSettings(): Promise<void>;
  // #194 바탕화면 위젯 '워크인 오늘'('android-widget-1') 새로고침 — 위젯을 두지 않았으면 앱이 아무것도 안 함
  refreshWidget(): Promise<void>;
  // #194 문자에 파일 바로 첨부('android-sms-attach-1'): 기본 문자 앱을 번호·본문·첨부(앱 캐시 파일만)로 채워 연다 — 보내기는 사람이
  shareToSms(o: { phones: string[]; body: string; files: { uri: string; mime: string }[] }): Promise<{ app: string; attached: number }>;
  // 메신저 3차 C12 앱 아이콘 배지('app-badge-1'): 안 읽은 알림 + 안 읽은 메시지 숫자(0 = 지움). 이 기기는 서버 푸시에도 같은 숫자가 실려 옴(aps.badge·data.badge)
  setBadge(o: { count: number }): Promise<void>;
  // #626 캡처 차단('android-secure-1'): 창에 FLAG_SECURE → 스크린샷·화면 녹화·최근 앱 미리보기·미러링 검정. 아이폰('ios-capture-detect-1')은 캡처를 감지해 'screenshot' 이벤트만(네이티브는 로컬)
  setSecureScreen(o: { on: boolean }): Promise<void>;
  addListener(ev: 'screenshot', fn: L): Promise<PluginListenerHandle>;
  // #528 처음 시작 '휴대폰 알림 맞추기'('android-permissions-1', 로컬 7819a4c): 상태 한 번에 읽기 · '워크인 오늘' 위젯 추가 창 · 앱 알림 설정 화면(권한을 한 번 거절해 시스템 창이 다시 안 뜰 때)
  // 결정 15-27 아이폰('ios-permissions-1', 로컬 1.1.4 예정 — docs/research/IOS_PERMISSIONS_SHEET_2026-10-27.md): 같은 세 메서드 + 잠금 화면 알람(AlarmKit, 'ios-alarmkit-1') 허용 요청
  permissionStatus(): Promise<PermissionStatus>;
  requestPinWidget(): Promise<{ requested: boolean }>;
  openNotificationSettings(): Promise<void>;
  requestAlarmAuthorization(): Promise<{ state: 'prompt' | 'denied' | 'granted' }>;
}
/** 안드로이드: notifications·fullScreen·exact·widgets·widgetPin · 아이폰(platform 'ios'): notifications·notifState·focus(시간 민감 알림, 못 쓰면 null)·alarmKit(못 쓰면 null)·widgetSupported·widgets */
export type PermissionStatus = {
  platform?: 'android' | 'ios'; notifications: boolean; fullScreen?: boolean; exact?: boolean; widgets: number; widgetPin: boolean; sdk?: number;
  notifState?: 'prompt' | 'denied' | 'granted'; focus?: boolean | null; alarmKit?: 'prompt' | 'denied' | 'granted' | null; widgetSupported?: boolean;
};
const WorkinNative = registerPlugin<WorkinNativePlugin>('WorkinNative');
export async function nativeCaps(): Promise<string[]> {
  if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable('WorkinNative')) return [];
  try { return ((await WorkinNative.getInfo()).caps ?? []).filter((c) => typeof c === 'string').slice(0, 20); } catch { return []; }
}
let capsOnce: Promise<string[]> | null = null;
const hasCap = async (c: string) => (await (capsOnce ??= nativeCaps())).includes(c);
const FULLSCREEN_ALARM = 'android-fullscreen-alarm-1';
/** #447 이 휴대폰의 전체화면 알람 상태(1.1.3 안드로이드만, 아니면 null) — 설정 › 알림의 허용 안내 */
export async function alarmDeviceStatus() {
  if (!(await hasCap(FULLSCREEN_ALARM))) return null;
  try { return await WorkinNative.alarmStatus(); } catch { return null; }
}
/** 안드로이드 14+ '전체화면 알림 허용' 설정 화면(그 아래 버전은 앱 알림 설정) */
export const openAlarmSettings = () => WorkinNative.openAlarmSettings();
const PERMISSIONS_CAP = 'android-permissions-1';
const IOS_PERMISSIONS_CAP = 'ios-permissions-1';
const nativePerms = async () => (await hasCap(PERMISSIONS_CAP)) || (await hasCap(IOS_PERMISSIONS_CAP));
const isIos = () => Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'ios';
/** #528 처음 시작 권한 상태 — 앱 1.1.3 안드로이드('android-permissions-1')·아이폰 네이티브('ios-permissions-1').
 *  결정 15-27: 아이폰 앱은 네이티브 메서드가 없어도(지금 1.1.x) 알림 허용 한 줄만 — 푸시 플러그인 권한으로 읽음. 웹·옛 안드로이드 앱은 null */
export async function permissionStatus(): Promise<PermissionStatus | null> {
  if (await nativePerms()) { try { return await WorkinNative.permissionStatus(); } catch { return null; } }
  if (!isIos() || !Capacitor.isPluginAvailable('FirebaseMessaging')) return null;
  try {
    const r = (await FirebaseMessaging.checkPermissions()).receive;
    return { platform: 'ios', notifications: r === 'granted', notifState: r === 'granted' ? 'granted' : r === 'denied' ? 'denied' : 'prompt', focus: null, alarmKit: null, widgetSupported: false, widgets: 0, widgetPin: false };
  } catch { return null; }
}
/** 앱 알림 설정 화면 — 네이티브 메서드가 없는 아이폰 앱은 'app-settings:'(Capacitor 가 앱 밖 주소를 시스템에 넘김 → 설정 › 워크인) */
export async function openNotificationSettings() {
  if (await nativePerms()) { await WorkinNative.openNotificationSettings(); return; }
  if (isIos()) window.location.href = 'app-settings:';
}
/** 15-27 아이폰 잠금 화면 알람(AlarmKit, iOS 26+) 허용 창 — 'ios-alarmkit-1' 앱만, 아니면 null */
export async function requestAlarmAuthorization(): Promise<string | null> {
  if (!(await hasCap('ios-alarmkit-1'))) return null;
  try { return (await WorkinNative.requestAlarmAuthorization()).state; } catch { return null; }
}
/** '워크인 오늘' 위젯 추가 시스템 창 — 런처가 지원하지 않으면 false(길게 눌러 추가 안내) */
export async function requestPinWidget(): Promise<boolean> {
  if (!(await hasCap(PERMISSIONS_CAP))) return false;
  try { return !!(await WorkinNative.requestPinWidget()).requested; } catch { return false; }
}
/** 메신저 3차 C12: 앱 아이콘 배지 = 안 읽은 알림 + 안 읽은 메시지(배지를 맞출 줄 아는 앱만, 아니면 아무것도 안 함) */
export async function setNativeBadge(count: number) {
  if (await hasCap('app-badge-1')) await WorkinNative.setBadge({ count: Math.max(0, Math.min(9999, Math.floor(count))) }).catch(() => {});
}
/** #194 1.1.3 바탕화면 위젯 새로고침 — 앱을 열 때·나갈 때·저장했을 때·로그아웃(위젯이 로그인 안내로) */
export async function refreshWidget() {
  if (await hasCap('android-widget-1')) await WorkinNative.refreshWidget().catch(() => {});
}
/** #626 안드로이드 실제 캡처 차단(FLAG_SECURE) — 정책이 켜진 세션(외부 고객사)에서 켜고 로그아웃·정책 꺼짐이면 끔. 플러그인 없는 앱(1.1.3 이하)은 아무것도 안 함 */
export async function setSecureScreen(on: boolean) {
  if (await hasCap('android-secure-1')) await WorkinNative.setSecureScreen({ on }).catch(() => {});
}
/** #626 아이폰 캡처 감지('screenshot' 이벤트) — 돌려주는 함수로 구독 해제. 감지 플러그인이 없으면 null */
export async function onNativeScreenshot(fn: () => void): Promise<(() => void) | null> {
  if (!(await hasCap('ios-capture-detect-1'))) return null;
  try { const h = await WorkinNative.addListener('screenshot', fn); return () => { h.remove(); }; } catch { return null; }
}
// 52ec734(로컬): filesystem·share·browser 플러그인 — 이 플러그인이 없는 예전 앱은 지금처럼 동작
interface BrowserPlugin { open(o: { url: string; presentationStyle?: string }): Promise<void>; close(): Promise<void> }
interface FsPlugin { writeFile(o: { path: string; data: string; directory: string; recursive?: boolean }): Promise<{ uri: string }> }
interface SharePlugin { share(o: { title?: string; text?: string; url?: string; files?: string[]; dialogTitle?: string }): Promise<unknown> }
const Browser = registerPlugin<BrowserPlugin>('Browser');
const Filesystem = registerPlugin<FsPlugin>('Filesystem');
const Share = registerPlugin<SharePlugin>('Share');
export const hasBrowser = () => Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('Browser');
/** 주소·글 공유(회의 주소 등 — 대표 11/19 #1070): 브라우저 공유 창 → 앱 공유 창. 둘 다 없으면 false(부르는 쪽이 복사로 대신) */
export async function shareLink(o: { title: string; text: string; url: string }): Promise<boolean> {
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') { await navigator.share(o); return true; }
  if (Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('Share')) { await Share.share({ ...o, dialogTitle: o.title }); return true; }
  return false;
}
/**
 * 화상회의 — 휴대폰 화면 전체 공유(대표 11/19). 웹 화면(브라우저·앱의 WebView)은 기기 화면을 잡을 수 없어 앱 쪽 기능(플러그인 'WorkinScreenShare')이 맡는다:
 * 앱이 기기 화면을 잡아(안드로이드 화면 녹화 권한 · 아이폰 방송 확장), 서버가 준 '화면 전용 입장권'(POST …/screen-ticket)으로 영상 서버에 따로 접속해 보낸다.
 * 플러그인이 없는 앱(예전 버전)·브라우저에서는 available = false → 단추가 보이지 않는다. 규격: docs/handoff/LOCAL_LOG.md '휴대폰 화면 공유' 요청.
 */
interface ScreenSharePlugin {
  isSupported(): Promise<{ supported: boolean }>;
  start(o: { url: string; token: string; title?: string }): Promise<{ started: boolean }>;
  stop(): Promise<void>;
  addListener(event: 'stopped', fn: () => void): Promise<PluginListenerHandle>;
}
const ScreenShareNative = registerPlugin<ScreenSharePlugin>('WorkinScreenShare');
export async function nativeScreenShareAvailable(): Promise<boolean> {
  if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable('WorkinScreenShare')) return false;
  try { return (await ScreenShareNative.isSupported()).supported === true; } catch { return false; }
}
export async function nativeScreenShareStart(o: { url: string; token: string; title?: string }) {
  const r = await ScreenShareNative.start(o);
  if (!r?.started) throw new Error('화면 공유를 시작하지 않았습니다(권한을 허용해야 합니다)');
}
export async function nativeScreenShareStop() { if (Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('WorkinScreenShare')) await ScreenShareNative.stop().catch(() => {}); }
/** 기기 쪽에서 공유가 끝났을 때(알림창의 [중지] 등) — 돌려주는 함수를 부르면 듣기를 멈춘다 */
export async function onNativeScreenShareStopped(fn: () => void): Promise<() => void> {
  const h = await ScreenShareNative.addListener('stopped', fn);
  return () => { void h.remove(); };
}
const canShareFiles = () => Capacitor.getPlatform() === 'ios' && Capacitor.isPluginAvailable('Filesystem') && Capacitor.isPluginAvailable('Share');
/** 예전 앱(플러그인 없음)에서는 서버 알림을 그대로 받는다 */
const hasLocal = () => Capacitor.isPluginAvailable('LocalNotifications');
import { api } from './client';
import { WN_ACTION_IDS, WN_OPEN_IDS, WN_SETS, wnCategory } from '@/lib/notifCategories';
import { deepPath } from '@/lib/deepLink';
import { markOpenedFromOutside } from './alarmOpened';

type Router = { push: (href: string) => void; replace: (href: string) => void };

/** 앱(안드로이드·iOS) 안에서 실행될 때만 동작: 푸시 토큰 등록, 알림 탭 → 해당 화면 이동, 딥링크, 뒤로가기 */
export async function initNative(router: Router) {
  if (!Capacitor.isNativePlatform()) return;
  document.documentElement.classList.add('native', `native-${Capacitor.getPlatform()}`); // 하단 시스템 바 여백 대체값(globals.css)
  // 점검 2026-10-16: 앱에서는 새 창(target=_blank)·직접 /api 내려받기 링크를 같은 창으로 — 새 창은 쿠키 없는 외부 브라우저로 가거나 빈 화면이 되고,
  // 같은 창 이동은 안드로이드 내려받기 처리기(쿠키 포함 DownloadManager)가 받는다. 다른 도메인 링크는 그대로(외부 브라우저)
  document.addEventListener('click', (e) => {
    const a = (e.target as HTMLElement | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
    if (!a || e.defaultPrevented) return;
    let u: URL; try { u = new URL(a.href, location.href); } catch { return; }
    if (u.protocol === 'blob:' || u.origin !== location.origin) return;
    // iOS: WKWebView 는 파일을 내려받지 않고 보여 주기만 함 → 받아서 공유 시트(파일에 저장·카톡 등)로
    if (canShareFiles() && (u.pathname.startsWith('/api/') || a.hasAttribute('download'))) { e.preventDefault(); saveViaShare(u.pathname + u.search); return; }
    // 대표 실기기(10/16): 첨부·자료실 파일을 안드로이드 내려받기 관리자로 넘기면 "내려받는 중"만 뜨고 안 받아짐(짧은 수명의 저장소 주소) →
    // 서버에서 주소를 받아 기기 브라우저로 연다(한글 파일 이름·내려받기를 브라우저가 처리)
    if (/^\/api\/(attachments|library)\/[^/]+\/download$/.test(u.pathname)) { e.preventDefault(); openFileExternally(u.pathname + u.search); return; }
    if (a.target === '_blank' || u.pathname.startsWith('/api/') || a.hasAttribute('download')) { e.preventDefault(); location.assign(u.pathname + u.search); }
  }); // 버블 단계: 화면의 자체 처리(미리보기 등 preventDefault)가 먼저
  const go = (link?: string) => {
    if (!link) return;
    try {
      const u = new URL(link, location.origin);
      router.push(u.pathname + u.search + u.hash);
    } catch {}
  };
  // 알림 탭 리스너는 맨 먼저(어떤 await 보다 앞) 등록: 플러그인이 보관해 둔 탭 이벤트를 바로 받아 해당 화면으로 이동하고 그 알림을 읽음 처리
  // 로컬 10/21 13:05 #409(대표 실기기): 알람형 알림의 [해제]/[10분 뒤]/[열기]·본문 탭 — 전에는 link 이동만 하고 actionId 를 보지 않아
  // ongoing 알림이 그대로 남고 재예약·결과 보고도 없었다. 로컬 예약·FCM 둘 다 같은 처리: 뜬 알림 지우기 → 미루기는 기기에서 재예약(서버 재발송에 기대지 않음) → POST /api/reminders/alarm → 토스트
  const alarmAction = async (actionId: string, n: { id?: number | string; title?: string; body?: string; extra?: any }, from: 'local' | 'fcm') => {
    const x = n.extra ?? {}; const act = actionId === 'tap' || !actionId ? 'open' : actionId;
    // ① 뜬 알림 지우기(ongoing 은 스와이프로 못 지우므로 여기서)
    if (from === 'local' && n.id !== undefined && hasLocal()) {
      const id = Number(n.id);
      await LocalNotifications.cancel({ notifications: [{ id }] }).catch(() => {});
      await (LocalNotifications as any).removeDeliveredNotificationsById?.({ ids: [id] })?.catch?.(() => {});
      await LocalNotifications.removeDeliveredNotifications({ notifications: [{ id, title: n.title ?? '', body: n.body ?? '' } as any] }).catch(() => {});
    } else if (from === 'fcm' && n.id !== undefined) await FirebaseMessaging.removeDeliveredNotifications({ notifications: [{ id: String(n.id), tag: x.key ? String(x.key) : undefined } as any] }).catch(() => {}); // 서버가 tag = 알림 id 로 보냄 — tag 없이는 안 지워졌다
    const report = (action: 'dismiss' | 'snooze', minutes?: number) => (x.kind && x.entityId ? api('/api/reminders/alarm', { body: { kind: x.kind, id: x.entityId, action, minutes, key: x.key ? String(x.key).slice(0, 200) : undefined } }).catch(() => {}) : Promise.resolve());
    const { toast } = await import('./ui');
    if (act === 'snooze') {
      const minutes = Math.min(120, Math.max(1, Number(x.snoozeMinutes) || 10));
      await scheduleSnooze({ title: n.title ?? '알람', body: n.body ?? '', minutes, extra: x });
      await report('snooze', minutes); toast.ok(`${minutes}분 뒤 다시 알립니다`); window.dispatchEvent(new Event('wos-refresh'));
    } else if (act === 'dismiss') { await report('dismiss'); toast.ok('알람을 해제했습니다'); window.dispatchEvent(new Event('wos-refresh')); }
    else {
      // 378차(대표 11/06 '알람 울릴 때 열기 눌렀으면 알람 사라져야'): [열기]·본문 탭 = 그 화면을 열고 알람 해제 — 전에는 화면만 열어
      // 서버 알람이 '해제 전'으로 남아 앱 위쪽 빨간 알람 띠가 다시 떴다. 화면을 먼저 열고(기다리지 않게) 뒤에서 해제
      markOpenedFromOutside(x.link); go(x.link);
      const viaNotif = from === 'fcm' && x.key ? api(`/api/notifications/${encodeURIComponent(String(x.key))}/action`, { body: { action: 'dismiss' } }).then(() => true, () => false) : Promise.resolve(false);
      if (!(await viaNotif)) await report('dismiss');
      if (x.entityId && (await hasCap(FULLSCREEN_ALARM))) await WorkinNative.settleAlarm({ entityId: String(x.entityId) }).catch(() => {}); // 울리는 전체 화면 알람 알림도
      window.dispatchEvent(new Event('wos-refresh'));
    }
  };
  // 앱 1.1.3 알림창 버튼(#130·#478, iOS): 알림의 [승인][수정 요청]·[답글][확인] 등 → 알림 액션 API(서버가 권한·상태 검사). 안드로이드 1.1.3 은 앱이 직접 처리(NotificationActionReceiver)
  const notifAction = async (nid: string, action: string, text: string | undefined, link?: string) => {
    const { toast } = await import('./ui');
    try {
      const r = await api<{ label?: string }>(`/api/notifications/${encodeURIComponent(nid)}/action`, { body: { action, ...(text?.trim() ? { text: text.trim() } : {}) } });
      toast.ok(`✓ ${r?.label ?? '처리했습니다'}`); window.dispatchEvent(new Event('wos-refresh'));
    } catch (err: any) { toast.error(err?.message ?? '처리하지 못했습니다 — 열어서 확인해 주세요'); go(link); }
  };
  FirebaseMessaging.addListener('notificationActionPerformed', (e: any) => {
    const d = e?.notification?.data ?? {};
    const aid = String(e?.actionId ?? 'tap');
    // #618 [승인함 열기]/[열기](open 버튼)는 서버 처리 없이 본문 탭과 같다(아래: 읽음 표시 + 그 화면으로)
    if (d.notificationId && d.alarm !== 'true' && d.alarm !== true && WN_ACTION_IDS.has(aid) && !WN_OPEN_IDS.has(aid)) { notifAction(String(d.notificationId), aid, e?.inputValue, d.link).catch(() => go(d.link)); return; }
    if (d.notificationId) api('/api/notifications/read', { method: 'POST', body: { ids: [d.notificationId] } }).then(() => window.dispatchEvent(new Event('wos-refresh'))).catch(() => {});
    if (d.alarm === 'true' || d.alarm === true) { alarmAction(String(e?.actionId ?? 'tap'), { id: e?.notification?.id, title: e?.notification?.title, body: e?.notification?.body, extra: { link: d.link, kind: d.taskId ? 'task' : undefined, entityId: d.taskId || undefined, alarm: true, snoozeMinutes: d.snoozeMinutes, key: d.notificationId } }, 'fcm').catch(() => go(d.link)); return; }
    go(d.link);
  });
  // 휴대폰 예약 알림(서버 연결 없이 정시에 울림) 탭·액션 → 알람이면 위 처리, 아니면 해당 화면
  if (hasLocal()) {
    // 버튼 묶음은 한 번에 등록(iOS 는 등록할 때마다 전체가 바뀜): 알람 + 서버 푸시의 aps.category 'wn.*'(src/lib/notifCategories — 서버와 같은 표).
    // iOS 버튼은 앱을 열고 처리(foreground) — 앱이 꺼진 채 뒤에서 처리하면 결과를 보여 줄 수 없어서
    LocalNotifications.registerActionTypes({ types: [{ id: 'alarm', actions: [{ id: 'dismiss', title: '해제', destructive: true }, { id: 'snooze', title: '10분 뒤' }, { id: 'open', title: '열기' }] },
      ...WN_SETS.map((set) => ({ id: wnCategory(set), actions: set.map((a) => ({ id: a.id, title: a.label, foreground: true, ...(a.input ? { input: true, inputButtonTitle: '보내기', inputPlaceholder: a.id === 'changes' ? '고칠 내용' : '답글' } : {}) })) }))] }).catch(() => {});
    LocalNotifications.addListener('localNotificationActionPerformed', (e: any) => {
      const n = e?.notification ?? {}; const x = n.extra ?? {};
      if (x.alarm === true || x.alarm === 'true') { alarmAction(String(e?.actionId ?? 'tap'), { id: n.id, title: n.title, body: n.body, extra: x }, 'local').catch(() => go(x.link)); return; }
      go(x.link);
    });
  }
  // #194 workos://tasks/{id}·workos://app/…·https://… 모두 · 378차: 안드로이드 전체 화면 알람 [워크인에서 열기]도 이 길(workos://app/…) — 같은 화면 알람은 AlarmBar 가 해제
  App.addListener('appUrlOpen', (e: any) => { const p = deepPath(String(e?.url ?? '')); markOpenedFromOutside(p); go(p); });
  // V14 39번: 하드웨어 뒤로 = 열린 시트·모달 닫기 → 이전 화면(history) → 홈 → (홈에서) 2초 안에 한 번 더 누르면 종료
  let exitAt = 0;
  App.addListener('backButton', async ({ canGoBack }: any) => {
    const { closeTopSheet } = await import('./backClose');
    if (closeTopSheet()) return;
    if (canGoBack && history.length > 1 && location.pathname !== '/') { history.back(); return; }
    // 점검 2026-10-16: 알림으로 처음 연 업무·일정 상세에서 뒤로 → 홈 대신 그 목록
    // #242 2단계: 바꿔 쓰기(replace) — 쌓으면 다음 뒤로가기가 방금 화면으로 돌아가 오가며 맴돎
    if (/^\/tasks\/[^/]+/.test(location.pathname)) { router.replace('/tasks'); return; }
    if (/^\/messages\/./.test(location.pathname)) { router.replace('/messages'); return; }
    if (location.pathname !== '/') { router.replace('/'); return; }
    if (Date.now() - exitAt < 2000) { App.exitApp(); return; }
    exitAt = Date.now();
    const { toast } = await import('./ui');
    toast.info('한 번 더 누르면 앱을 닫습니다');
  });

  FirebaseMessaging.addListener('notificationReceived', (e: any) => {
    // 일정·업무가 바뀌면 서버가 조용한 메시지를 보낸다 → 예약 다시 맞춤
    if (e?.notification?.data?.type === 'reminders-changed') { resyncReminders(); return; }
    window.dispatchEvent(new Event('wos-refresh'));
  });
  // 앱 시작·복귀·화면에서 저장했을 때 예약 다시 맞춤 · #194 위젯은 앱을 나갈 때(바탕화면이 보일 때)·저장했을 때·앱을 열 때 새로고침
  App.addListener('appStateChange', ({ isActive }: any) => { if (isActive) resyncReminders(); else refreshWidget(); });
  let t: ReturnType<typeof setTimeout> | undefined;
  window.addEventListener('wos-refresh', () => { clearTimeout(t); t = setTimeout(() => { resyncReminders(); refreshWidget(); }, 1500); });
  createAlarmChannel().catch(() => {});
  resyncReminders();
  refreshWidget();
  FirebaseMessaging.addListener('tokenReceived', (e: any) => registerToken(e.token));
  // 첫 실행: 시스템 권한 창을 바로 띄우지 않고, 이유를 먼저 보여 주는 안내(AppShell)를 띄운다
  const perm = await FirebaseMessaging.checkPermissions().catch(() => ({ receive: 'prompt' }));
  if (perm.receive === 'granted') { await enableNativePush().catch(() => {}); return; }
  let asked = false;
  try { asked = localStorage.getItem('wos_push_asked') === '1'; } catch {}
  // #528: 권한 안내 창이 있는 앱(안드로이드 1.1.3+ · 결정 15-27 아이폰)은 그 창이 알림 허용까지 맡음 — 옛 안드로이드 앱만 예전 '알림 받기' 창
  if (perm.receive !== 'denied' && !asked && !(await hasCap(PERMISSIONS_CAP)) && !isIos()) window.dispatchEvent(new Event('wos-push-ask'));
}

/** 앱 알림 켜기: 권한 요청 → FCM 토큰 등록. 거부되면 오류 */
export async function enableNativePush() {
  try { localStorage.setItem('wos_push_asked', '1'); } catch {}
  const perm = await FirebaseMessaging.requestPermissions();
  if (perm.receive !== 'granted') throw new Error('알림 권한이 꺼져 있습니다. 휴대폰 설정 → 앱 → 워크인 → 알림에서 허용해 주세요.');
  const { token } = await FirebaseMessaging.getToken();
  await registerToken(token);
}

async function registerToken(token: string) {
  if (!token) return;
  const local = hasLocal() && (await LocalNotifications.checkPermissions().catch(() => ({ display: 'denied' }))).display === 'granted';
  await api('/api/push/subscribe', { body: { kind: 'fcm', endpoint: token, platform: Capacitor.getPlatform(), localReminders: local, caps: await nativeCaps() } });
  try { localStorage.setItem('wos_push_endpoint', token); } catch {}
}

/**
 * 휴대폰 예약 알림: 앞으로 7일 미리 알림(최대 64개)을 받아 기기에 예약한다.
 * 서버 정기 실행이 늦어도 정시에 울리고, 이 기기는 서버가 같은 미리 알림을 보내지 않는다(localReminders).
 */
let syncing: Promise<void> | null = null, again = false, channel = false;

/**
 * 대표 10/22: 알람은 소리 없이 진동만. 안드로이드 채널 소리는 만든 뒤 못 바꿔서 새 채널(alarm_vibrate)을 만든다.
 * 플러그인은 sound 를 비우면 기본 알림음을 쓰므로 무음 파일(silence)을 지정 — 앱에 무음 파일(안드로이드 res/raw/silence.wav · iOS 번들 silence.wav)이 들어가면 확실히 무음,
 * 파일이 아직 없는 앱도 안드로이드는 열 수 없는 소리라 울리지 않는다. 진동은 채널 기본 진동.
 * FCM 알람 푸시도 같은 채널(서버 push.ts ALARM_CHANNEL) — 로컬 알림 권한이 없어도 채널은 만들어 둔다.
 */
export const ALARM_CHANNEL = 'alarm_vibrate';

/** 대표 10/22: 기기에 예약한 알람 id ↔ 업무·일정 — 앱 안 띠에서 [해제]/[10분 뒤]를 눌렀을 때 이미 울린(고정된) 휴대폰 알림을 찾아 지우려고 */
type AlarmRef = { id: number; entityId: string; at: number };
const ALARM_KEY = 'wos_alarm_ids';
function loadAlarms(): AlarmRef[] { try { return JSON.parse(localStorage.getItem(ALARM_KEY) || '[]'); } catch { return []; } }
function rememberAlarms(add: AlarmRef[], replaceFuture = false) {
  const now = Date.now();
  // 지난 하루치(이미 울린 것)는 남기고, 다시 맞출 때 앞으로 울릴 것은 새 목록으로
  const keep = loadAlarms().filter((a) => a.at > now - 86_400_000 && (!replaceFuture || a.at <= now));
  try { localStorage.setItem(ALARM_KEY, JSON.stringify([...keep, ...add].slice(-200))); } catch { /* 저장 못 함 */ }
}
async function scheduleSnooze(o: { title: string; body: string; minutes: number; extra: any }) {
  const id = (Math.floor(Date.now() / 1000) % 1_000_000_000) + 1_000_000_000, at = Date.now() + o.minutes * 60_000;
  // #447 1.1.3: 전체화면 알람 앱은 알람시계 예약(잠금 화면 위)으로 — 결과 보고는 앱이 직접
  if (await hasCap(FULLSCREEN_ALARM)) {
    const x = o.extra ?? {};
    await WorkinNative.addAlarm({ id, at, title: o.title, body: o.body, link: x.link ?? '/', kind: x.kind, entityId: x.entityId, key: x.key ? String(x.key) : undefined, snoozeMinutes: o.minutes, snooze: true }).catch(() => {});
    return;
  }
  if (!hasLocal()) return;
  await LocalNotifications.schedule({ notifications: [{
    id, title: o.title, body: o.body, channelId: ALARM_CHANNEL, sound: ALARM_SOUND, actionTypeId: 'alarm', ongoing: true,
    schedule: { at: new Date(at), allowWhileIdle: true }, extra: { ...o.extra, alarm: true, snoozed: (Number(o.extra?.snoozed) || 0) + 1 } }] }).catch(() => {});
  if (o.extra?.entityId) rememberAlarms([{ id, entityId: String(o.extra.entityId), at }]);
}
/**
 * 앱 안 알람 띠에서 [해제]/[10분 뒤]를 눌렀을 때 휴대폰 쪽 정리:
 * ① 이미 울려 알림창에 고정된 같은 업무·일정의 기기 예약 알람 지우기 ② 서버 푸시(FCM, tag = 알림 id) 지우기
 * ③ [10분 뒤]면 이 기기에 10분 뒤 알람 다시 예약(기기 예약을 쓰는 휴대폰은 서버가 같은 알림을 다시 푸시하지 않음)
 */
export async function settleAlarmOnDevice(n: { notificationId: string; entityId: string | null; entityType: string | null; title: string; body: string; link: string }, action: 'dismiss' | 'snooze') {
  if (!Capacitor.isNativePlatform()) return;
  const now = Date.now();
  if (n.entityId && (await hasCap(FULLSCREEN_ALARM))) await WorkinNative.settleAlarm({ entityId: n.entityId }).catch(() => {}); // #447 울리는 전체화면 알람 알림 지우기
  if (hasLocal() && n.entityId) {
    const fired = loadAlarms().filter((a) => a.entityId === n.entityId && a.at <= now + 60_000);
    if (fired.length) await LocalNotifications.cancel({ notifications: fired.map((a) => ({ id: a.id })) }).catch(() => {});
  }
  const fcm = FirebaseMessaging as any;
  const d = await fcm.getDeliveredNotifications?.().catch(() => null);
  const mine = (d?.notifications ?? []).filter((x: any) => x?.tag === n.notificationId);
  if (mine.length) await FirebaseMessaging.removeDeliveredNotifications({ notifications: mine.map((x: any) => ({ id: String(x.id), tag: x.tag })) as any }).catch(() => {});
  if (action === 'snooze' && (await hasCap(FULLSCREEN_ALARM) || (hasLocal() && (await LocalNotifications.checkPermissions().catch(() => ({ display: 'denied' }))).display === 'granted'))) {
    await scheduleSnooze({ title: n.title, body: n.body, minutes: 10, extra: { link: n.link, kind: n.entityType === 'event' ? 'event' : n.entityType === 'task' ? 'task' : undefined, entityId: n.entityId ?? undefined, key: n.notificationId, snoozeMinutes: 10 } });
  }
}
const ALARM_SOUND = 'silence.wav';
let alarmChannel = false;
async function createAlarmChannel() {
  if (alarmChannel || Capacitor.getPlatform() !== 'android') return;
  const c = { id: ALARM_CHANNEL, name: '알람(진동)', description: '알람처럼 울리는 일정·마감 — 소리 없이 진동', importance: 5, visibility: 1, vibration: true, sound: ALARM_SOUND };
  if (hasLocal()) await LocalNotifications.createChannel(c).catch(() => {});
  else await (FirebaseMessaging as any).createChannel?.(c)?.catch?.(() => {});
  alarmChannel = true;
}
export function resyncReminders(): Promise<void> {
  if (!Capacitor.isNativePlatform() || !hasLocal()) return Promise.resolve();
  if (syncing) { again = true; return syncing; }
  syncing = (async () => {
    try {
      if ((await LocalNotifications.checkPermissions()).display !== 'granted') return;
      if (!channel && Capacitor.getPlatform() === 'android') {
        await LocalNotifications.createChannel({ id: 'reminders', name: '미리 알림', description: '일정·마감·아침 브리핑', importance: 4, visibility: 1, vibration: true }).catch(() => {});
        await createAlarmChannel();
        channel = true;
      }
      const { reminders } = await api('/api/reminders/upcoming');
      const pending = await LocalNotifications.getPending() as { notifications: { id: number; extra?: any }[] };
      // 대표 10/22: [10분 뒤]로 기기에 다시 예약한 알람(extra.snoozed)은 남긴다 — 전에는 직후 다시 맞춤이 지워 10분 뒤에 안 울렸다
      const stale = pending.notifications.filter((n) => !n.extra?.snoozed);
      if (stale.length) await LocalNotifications.cancel({ notifications: stale.map((n) => ({ id: n.id })) });
      let list = (reminders as { id: number; key: string; fireAt: string; title: string; body: string; link: string; kind?: string; entityId?: string; alarm?: boolean; snoozeMinutes?: number; actions?: { id: string; label: string }[] }[]).filter((r) => new Date(r.fireAt).getTime() > Date.now()).slice(0, 64);
      // #447 1.1.3 전체화면 알람 앱: 알람은 알람시계 예약(잠금 화면 위 전체 화면·[해제][n분 뒤][열기], 재부팅 뒤 다시 예약) — 앞으로 울릴 알람 전체를 이 목록으로 바꿈. 나머지 미리 알림만 아래 로컬 예약
      if (await hasCap(FULLSCREEN_ALARM)) {
        const alarms = list.filter((r) => r.alarm);
        await WorkinNative.setAlarms({ alarms: alarms.map((r) => ({ id: r.id, at: Date.parse(r.fireAt), title: r.title, body: r.body, link: r.link, kind: r.kind, entityId: r.entityId, key: r.key, snoozeMinutes: r.snoozeMinutes ?? 10 })) });
        list = list.filter((r) => !r.alarm);
      }
      // 로컬 10/20(대표): alarm 이면 알람 채널(전체 화면·소리·[해제][10분 뒤] — 네이티브가 extra 를 보고 처리, 결과는 POST /api/reminders/alarm)
      rememberAlarms(list.filter((r) => r.alarm && r.entityId).map((r) => ({ id: r.id, entityId: r.entityId!, at: Date.parse(r.fireAt) })), true);
      if (list.length) await LocalNotifications.schedule({ notifications: list.map((r) => ({
        id: r.id, title: r.title, body: r.body, channelId: r.alarm ? ALARM_CHANNEL : 'reminders', ...(r.alarm ? { sound: ALARM_SOUND } : {}), ...(r.alarm ? { actionTypeId: 'alarm', ongoing: true } : {}),
        schedule: { at: new Date(r.fireAt), allowWhileIdle: true }, extra: { link: r.link, key: r.key, kind: r.kind, entityId: r.entityId, alarm: !!r.alarm, snoozeMinutes: r.snoozeMinutes ?? 10, actions: r.actions ?? [] },
      })) });
    } catch { /* 오프라인 등: 기존 예약 유지 */ } finally {
      syncing = null;
      if (again) { again = false; resyncReminders(); }
    }
  })();
  return syncing;
}

/** 로그아웃: 이 기기에 남은 예약 지우기 */
export async function clearReminders() {
  if (!Capacitor.isNativePlatform()) return;
  if (await hasCap(FULLSCREEN_ALARM)) await WorkinNative.setAlarms({ alarms: [] }).catch(() => {}); // #447 로그아웃하면 이 기기 알람시계 예약도 지움
  if (!hasLocal()) return;
  const p = await LocalNotifications.getPending().catch(() => ({ notifications: [] as { id: number }[] }));
  if (p.notifications.length) await LocalNotifications.cancel({ notifications: p.notifications.map((n) => ({ id: n.id })) }).catch(() => {});
}

export function isNativeApp() {
  return Capacitor.isNativePlatform();
}

/**
 * 418차 2부(대표 11/19 — 안드로이드의 네이버 앱 안 브라우저에서 '아이폰은…' 안내가 나옴): 알림을 못 받는 까닭을 기기·브라우저에 맞게.
 * 아이폰·아이패드 = 앱 또는 홈 화면 웹앱 · 다른 앱 안 브라우저(네이버·카카오톡 등) = 크롬으로 열기 또는 앱 설치 · 그 밖 = 최신 브라우저
 */
export function pushUnsupportedMsg(ua: string, touchPoints = 0) {
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1);
  if (ios) return '아이폰·아이패드는 워크인 앱 또는 "홈 화면에 추가"한 웹앱에서 알림을 받을 수 있습니다.';
  if (/NAVER\(inapp|KAKAOTALK|Instagram|FBAN|FBAV|FB_IAB|Line\/|DaumApps|BAND\/|; wv\)/i.test(ua)) return '지금은 다른 앱 안의 브라우저라 알림을 받을 수 없습니다. 크롬(또는 삼성 인터넷)으로 열거나 워크인 앱을 설치해 주세요.';
  return '이 브라우저는 알림(웹 푸시)을 지원하지 않습니다. 크롬·엣지 같은 최신 브라우저나 워크인 앱을 써 주세요.';
}
/** 웹 푸시 구독 (PC·안드로이드 크롬, iOS 홈 화면 웹앱 16.4+) */
export async function subscribeWebPush(): Promise<string> {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) throw new Error(pushUnsupportedMsg(navigator.userAgent, navigator.maxTouchPoints));
  const { publicKey } = await api('/api/push/vapid');
  if (!publicKey) throw new Error('서버에 웹 푸시 키가 설정되지 않았습니다 (관리자 설정 필요)');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('알림 권한이 거부되었습니다. 브라우저 설정에서 허용해 주세요.');
  const reg = await navigator.serviceWorker.register('/sw.js');
  await navigator.serviceWorker.ready;
  const key = Uint8Array.from(atob(publicKey.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (publicKey.length % 4)) % 4)), (c) => c.charCodeAt(0));
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  const j = sub.toJSON() as any;
  await api('/api/push/subscribe', { body: { kind: 'webpush', endpoint: j.endpoint, keys: j.keys, platform: 'web' } });
  try { localStorage.setItem('wos_push_endpoint', j.endpoint); } catch {}
  return j.endpoint;
}

/** iOS 내려받기: 쿠키 포함으로 받아 임시 저장 → 공유 시트("파일에 저장" 등) */
/** 첨부·자료실 파일: 서버가 권한 확인 후 주는 서명 주소를 기기 브라우저(없으면 앱 밖 이동)로 연다 */
export async function openFileExternally(path: string) {
  const { toast } = await import('./ui');
  try {
    const r = await api<{ url: string }>(`${path}${path.includes('?') ? '&' : '?'}json=1`);
    if (hasBrowser()) await Browser.open({ url: r.url });
    else window.location.href = r.url; // 다른 도메인 = 앱 밖 기기 브라우저
  } catch (e: any) { toast.error(e?.message ?? '파일을 열지 못했습니다'); }
}
async function saveViaShare(path: string) {
  const { toast } = await import('./ui');
  try {
    const r = await fetch(path, { credentials: 'include' });
    if (!r.ok) throw new Error((await r.json().catch(() => null))?.error?.message ?? '내려받지 못했습니다');
    const cd = r.headers.get('content-disposition') ?? '';
    const name = decodeURIComponent(/filename\*=UTF-8''([^;]+)/i.exec(cd)?.[1] ?? /filename="?([^";]+)/i.exec(cd)?.[1] ?? path.split('?')[0].split('/').pop() ?? 'file').replace(/[\\/:*?"<>|]/g, '_');
    const blob = await r.blob();
    const data = await new Promise<string>((ok, fail) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(',')[1] ?? ''); fr.onerror = () => fail(fr.error); fr.readAsDataURL(blob); });
    const { uri } = await Filesystem.writeFile({ path: name, data, directory: 'CACHE' });
    await Share.share({ title: name, files: [uri], dialogTitle: '파일 저장·보내기' });
  } catch (e: any) { if (!/cancel/i.test(String(e?.message))) toast.error(e?.message || '내려받지 못했습니다'); }
}

/**
 * #1107(대표 안드로이드 실기기 11/21 — 카카오 로그인 뒤 '아무 표시 없이 제자리'): 복귀 링크 workos://open/auth/app?t=… 를 받는 처리기(appUrlOpen)가
 * 앱 틀(AppShell → initNative)에만 있어, 로그인 화면에서 시작한 소셜 로그인의 복귀를 아무도 받지 않았음. 로그인 화면에서도 받게 함.
 * 앱이 뒤에서 꺼졌다가 그 링크로 다시 켜진 경우(launch URL)도 받고, 같은 링크를 두 번 쓰지 않음(표는 1회용)
 */
let oauthWatching = false;
export async function watchOAuthReturn() {
  if (!Capacitor.isNativePlatform() || oauthWatching) return;
  oauthWatching = true;
  const take = (raw: string) => {
    const p = deepPath(raw);
    if (!/^\/auth\/app(\?|$)/.test(p)) return;
    try { if (sessionStorage.getItem('wos_oauth_return') === raw) return; sessionStorage.setItem('wos_oauth_return', raw); } catch {}
    location.assign(p);
  };
  App.addListener('appUrlOpen', (e: any) => take(String(e?.url ?? '')));
  try { const l = await App.getLaunchUrl(); if (l?.url) take(l.url); } catch {}
}

/** 앱 소셜 로그인: 검증값(앱 보관) 만들고 시스템 브라우저로 시작 → 끝나면 workos://open/auth/app 으로 돌아옴 */
export async function openOAuthInBrowser(startPath: string, base?: string) {
  await watchOAuthReturn();
  const v = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('');
  const ac = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v))), (b) => b.toString(16).padStart(2, '0')).join('');
  try { localStorage.setItem('wos_oauth_v', v); } catch {}
  // 397차 #1023(애플 11/06 반려 2.1(a) — 아이패드에서 'Sign in with Apple' 을 누르면 빈 창): 'popover' 는 아이폰에서는 시트로 바뀌지만 아이패드에서는 진짜 팝업으로 뜨고,
  // 크기를 주지 않으면(Capacitor setCenteredPopover 는 위치만 잡음) 로그인 화면이 그려지지 않는 작은 빈 창이 됨 → 기본값인 전체 화면으로(아이폰·아이패드 같은 모양)
  // #1114: 처음부터 정식 주소(base = 서버 APP_URL)로 — 앱 주소(dagym-workspace.vercel.app)가 먼저 보였다 넘어가지 않게. 검증값·넘겨받기는 그대로 앱 주소에서
  const origin = base && /^https:\/\//.test(base) ? base.replace(/\/$/, '') : location.origin;
  await Browser.open({ url: `${origin}${startPath}${startPath.includes('?') ? '&' : '?'}ac=${ac}`, presentationStyle: 'fullscreen' });
}
export function takeOAuthVerifier() {
  try { const v = localStorage.getItem('wos_oauth_v'); localStorage.removeItem('wos_oauth_v'); return v; } catch { return null; }
}
export function closeSystemBrowser() { if (hasBrowser()) Browser.close().catch(() => {}); }

/** V19 견적서: 앱에서 PDF 를 공유창으로(카카오톡·문자 등) — 서버 주소를 쿠키 포함으로 받아 임시 저장 후 Share. 웹이면 false(내려받기로) */
export async function shareServerFile(path: string, title = '파일'): Promise<boolean> {
  if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable('Filesystem') || !Capacitor.isPluginAvailable('Share')) return false;
  const r = await fetch(path, { credentials: 'include' });
  if (!r.ok) throw new Error('파일을 받지 못했습니다');
  const cd = r.headers.get('content-disposition') ?? '';
  const name = decodeURIComponent(/filename\*=UTF-8''([^;]+)/i.exec(cd)?.[1] ?? /filename="?([^";]+)/i.exec(cd)?.[1] ?? 'file.pdf').replace(/[\\/:*?"<>|]/g, '_');
  const buf = new Uint8Array(await r.arrayBuffer());
  let b64 = ''; for (let i = 0; i < buf.length; i += 0x8000) b64 += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  const w = await Filesystem.writeFile({ path: name, data: btoa(b64), directory: 'CACHE' });
  await Share.share({ title, files: [w.uri], dialogTitle: title });
  return true;
}

/** #194 앱 1.1.3(안드로이드 'android-sms-attach-1'): 문자에 파일을 바로 붙일 수 있나 — 아니면 지금처럼 14일 내려받기 주소 */
export async function canSmsAttach() {
  return Capacitor.getPlatform() === 'android' && Capacitor.isPluginAvailable('Filesystem') && (await hasCap('android-sms-attach-1'));
}
/** kind 'card' = 12/01 내 명함 그림(id = 공개 명함 그림 주소) */
export type SmsFile = { kind: 'att' | 'lib' | 'card'; id: string; name: string; size: number; mime?: string };
/**
 * #194 문자 첨부 준비: 권한을 확인한 서명 주소로 받아(쿠키 없이 — 저장소 CORS) 앱 캐시 sms/보낸 시각/원래 이름 에 저장 → 문자 앱에 그 이름으로 붙는다.
 * 받지 못한 파일(링크 첨부·워크인 문서·연결 끊김)은 failed 로 돌려준다 — 화면이 본문에 내려받기 주소를 넣는다.
 */
export async function cacheForSms(files: SmsFile[]) {
  const ok: { uri: string; mime: string; name: string; size: number }[] = [], failed: SmsFile[] = [];
  const dir = `sms/${Date.now()}`, used = new Set<string>();
  for (const x of files) {
    try {
      const j = x.kind === 'card' ? { url: x.id, mime: x.mime ?? 'image/png', external: false }
        : await api<{ url: string; mime?: string | null; external?: boolean }>(`/api/${x.kind === 'att' ? 'attachments' : 'library'}/${encodeURIComponent(x.id)}/download?json=1`);
      if (j?.external || !j?.url) throw new Error('파일이 아닌 링크');
      const r = await fetch(j.url, { credentials: 'omit' });
      if (!r.ok) throw new Error(`내려받기 ${r.status}`);
      const blob = await r.blob();
      const data = await new Promise<string>((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1] ?? ''); fr.onerror = () => rej(fr.error); fr.readAsDataURL(blob); });
      let name = x.name.replace(/[\\/:*?"<>|]/g, '_').slice(0, 120) || 'file';
      if (used.has(name)) name = `(${used.size + 1}) ${name}`;
      used.add(name);
      const { uri } = await Filesystem.writeFile({ path: `${dir}/${name}`, data, directory: 'CACHE', recursive: true });
      ok.push({ uri, mime: j.mime || blob.type || x.mime || 'application/octet-stream', name: x.name, size: blob.size });
    } catch { failed.push(x); }
  }
  return { ok, failed };
}
/** #194 기본 문자 앱을 번호·본문·첨부로 채워 연다(보내기는 사람이). 못 열면 오류 → 화면은 예전 방식(sms: 주소·내려받기 링크) */
export const smsWithFiles = (o: { phones: string[]; body: string; files: { uri: string; mime: string }[] }) => WorkinNative.shareToSms(o);
