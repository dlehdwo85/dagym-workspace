// 인스타 상단 고정 3장 '연결형' (대표 요청 2026-10-19, 워크인 세션 경유) — 3240×1350 한 장을 1080×1350 세 장으로 나눈다.
// 왼쪽 칸: 로고·큰 문구 / 가운데 칸: 하는 일(사실만) / 오른쪽 칸: 실제 화면 또는 실제 사진. 생성 인물·생성 장면 없음.
// 칸 경계는 프로필 격자에서 양옆이 약 34px 잘리고 칸 사이가 벌어지므로, 글자·로고는 경계에서 90px 이상 떨어뜨린다.
// 문구 근거: content/brand/facts.md (다짐 = 위탁운영 — 가격비교 앱 '다짐(多Gym)'과 다른 회사).
// 실행: OUT=<폴더> node scripts/brand/pinned-panorama.cjs
const sharp = require("sharp");
const path = require("path");
const fs = require("fs");
const ROOT = path.join(__dirname, "../..");
const OUT = process.env.OUT;
const CAP = process.env.CAP || "C:/Users/User/Desktop/workin-ui-captures";
const W = 3240, H = 1350, T = 1080, F = "Malgun Gothic";
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");

async function phone(src, w) {
  const meta = await sharp(src).metadata(); const bez = Math.round(w * 0.035), sw = w - bez * 2, r = Math.round(w * 0.16), sh = Math.round(sw * Math.min(2.06, meta.height / meta.width)), h = sh + bez * 2; // 12/17: 원본 비율대로(양옆 잘림 방지)
  const scr = await sharp(src).resize(sw, sh, { fit: "cover", position: "top" })
    .composite([{ input: Buffer.from(`<svg width="${sw}" height="${sh}"><rect width="${sw}" height="${sh}" rx="${r - bez}" fill="#fff"/></svg>`), blend: "dest-in" }]).png().toBuffer();
  const body = Buffer.from(`<svg width="${w}" height="${h}"><rect width="${w}" height="${h}" rx="${r}" fill="#0b1220"/><rect x="2" y="2" width="${w - 4}" height="${h - 4}" rx="${r - 2}" fill="none" stroke="#475569" stroke-width="3"/></svg>`);
  return { buf: await sharp(body).composite([{ input: scr, left: bez, top: bez }]).png().toBuffer(), w, h };
}
async function photo(src, w, h, r = 36) {
  const buf = await sharp(src).rotate().resize(w, h, { fit: "cover" }).composite([{ input: Buffer.from(`<svg width="${w}" height="${h}"><rect width="${w}" height="${h}" rx="${r}" fill="#fff"/></svg>`), blend: "dest-in" }]).png().toBuffer();
  return { buf, w, h };
}
/** 실사 두 장을 위아래로 (따뜻한 톤 보정만) */
async function stack(srcs, w, h, gap = 24) {
  const ph = Math.round((h - gap) / 2);
  const tiles = await Promise.all(srcs.map(async (p) => (await photo(await sharp(p).rotate().modulate({ brightness: 1.03, saturation: 1.04 }).linear(1.05, -6).toBuffer(), w, ph)).buf));
  const buf = await sharp({ create: { width: w, height: h, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite(tiles.map((t, i) => ({ input: t, left: 0, top: i * (ph + gap) }))).png().toBuffer();
  return { buf, w, h };
}
async function shadow(w, h, r) {
  return sharp(Buffer.from(`<svg width="${w + 160}" height="${h + 160}"><rect x="80" y="100" width="${w}" height="${h}" rx="${r}" fill="#000" fill-opacity="0.35"/></svg>`)).blur(40).png().toBuffer();
}
const chips = (x, y, items, { fg, bg, size = 34, gap = 22 }) => items.map((t, i) => {
  const wd = [...t].reduce((s, c) => s + (c.charCodeAt(0) < 128 ? size * 0.58 : size), 0) + 64;
  return `<rect x="${x}" y="${y + i * (size + 50 + gap)}" width="${wd}" height="${size + 50}" rx="${(size + 50) / 2}" fill="${bg}"/>
    <text x="${x + 32}" y="${y + i * (size + 50 + gap) + size + 13}" font-family="${F}" font-weight="700" font-size="${size}" fill="${fg}">${esc(t)}</text>`;
}).join("");

const BRANDS = {
  hilink: {
    bg: ["#0a1a3f", "#123a8c", "#1d6bff"], accent: "#7fb2ff",
    logo: path.join(ROOT, "public/brand/hilink/logo/hilink-icon-512.png"), name: "HI-LINK 하이링크",
    // 대표 결정 10/20: 홈페이지 v6 문구에 맞춤
    kicker: "주거 생활·커뮤니티 통합관리 플랫폼", title: ["하이링크로", "주거 생활을", "하나로 연결하다."],
    middleTitle: "입주민 앱과 관리사무소를 한 번에",
    middle: ["얼굴 등록 · 출입", "시설 예약 · 이용권", "결제 · 관리비 연동", "관리사무소 운영 화면"],
    foot: "도입 문의 1555-2564 · hi-link.co.kr",
    // 대표 승인 10/20 + 교체 지시: 입주민 앱 홈 화면 (hilink-website public/product/demo/apartment/apartment-home.webp, 데모 데이터)
    right: { kind: "phone", src: path.join(ROOT, "public/brand/hilink/app/resident-home-demo.webp") },
  },
  dagym: {
    bg: ["#0c1529", "#14213d", "#1f3360"], accent: "#f2b134",
    logo: path.join(ROOT, "public/brand/dagym/logo/dagym-hexagon-blog-profile.png"), name: "DAGYM 주식회사 다짐",
    kicker: "커뮤니티·피트니스 시설 전문 위탁운영", title: ["커뮤니티 시설,", "운영은 다짐"],
    middleTitle: "진단부터 개선까지 8단계로 운영",
    middle: ["헬스장 · 골프연습장 · GX", "독서실 · 작은도서관 · 카페", "인력 배치 · 프로그램", "매주 현장 점검 · 보고"],
    foot: "운영 상담 1555-2564 · dagym-in.co.kr",
    // 대표 요청 2026-10-19 "다짐 운영사진 더 고급스러운걸로": 원목 라운지 + 조명 헬스장 (실사, 밝기·색만 보정)
    right: { kind: "stack", src: [path.join(ROOT, "public/brand/real/2026-10/lobby/lobby-07.jpg"), path.join(ROOT, "public/brand/real/2026-10/gym/gym-14.jpg")] },
  },
  workin: {
    // 대표 12/17 "워크인도 상단에 고정게시물 3개" — 10/19 판 갱신: 로고 S3, 요금 사실 14일 무료 체험, 문구는 11/20 검수 통과 소개·스토어 문구에서만
    bg: ["#063b36", "#0b5a52", "#0F766E"], accent: "#99f6e4",
    logo: "C:/Users/user/Documents/DAGYM-DEV/dagym-workspace/docs/handoff/brand/workin-s3/icon-1024-rounded.png", name: "워크인 WorkIn",
    kicker: "세 공간, 한 계정", title: ["업무, 영업,", "마케팅까지", "한 곳에서"],
    middleTitle: "필요한 공간만 켜서 써요",
    middle: ["업무 · 일정 · 결재 · 메시지", "영업 · 리드 · 입찰 · 계약", "마케팅 · 콘텐츠 승인 · 광고 성과", "공통 기능 · AI 비서 · 자료실 · 점검"],
    foot: "14일 무료 체험 · work-in.dev",
    // 시험 서버 가상 회사 '하늘솔루션'(지어낸 이름) 홈 화면 원본 — docs/handoff/store/v5-general/captures/app-01.png
    right: { kind: "phone", src: "C:/Users/user/AppData/Local/Temp/claude/s/692165382452/scratchpad/workin-pin/screen-padded.png" /* 원본 위·양옆에 흰 여백(둥근 모서리에 글자 잘림 방지) */ },
  },
  bodylab: {
    bg: ["#09060f", "#1a0f2e", "#3b1a6b"], accent: "#c084fc",
    logo: null, name: "BODYLAB FITNESS",
    kicker: "바디랩 피트니스 두정점", title: ["24시간,", "언제든 운동"],
    middleTitle: "천안 두정 아크로텔 2층",
    middle: ["24시간 · 연중무휴", "헬스 · PT · GX", "무인 키오스크 결제", "회원 주차 3시간 무료"],
    foot: "상담 041-417-5535 · 네이버 예약",
    right: { kind: "photo", src: path.join(ROOT, "public/brand/bodylab/dujeong/biz-033.jpg") },
  },
};

async function build(key) {
  const b = BRANDS[key];
  const [c1, c2, c3] = b.bg;
  const svg = `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg"><defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="0.35"><stop offset="0" stop-color="${c1}"/><stop offset="0.6" stop-color="${c2}"/><stop offset="1" stop-color="${c3}"/></linearGradient>
    <radialGradient id="r" cx="0.78" cy="0.25" r="0.5"><stop offset="0" stop-color="#fff" stop-opacity="0.10"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient></defs>
    <rect width="${W}" height="${H}" fill="url(#g)"/><rect width="${W}" height="${H}" fill="url(#r)"/>
    <!-- 세 칸을 잇는 선: 칸이 하나의 그림이라는 신호 -->
    <path d="M 0 1120 C 900 1000, 1500 1240, 2300 1080 S 3240 960, 3240 960" stroke="${b.accent}" stroke-opacity="0.45" stroke-width="6" fill="none"/>
    <path d="M 0 1180 C 900 1060, 1500 1300, 2300 1140 S 3240 1020, 3240 1020" stroke="${b.accent}" stroke-opacity="0.2" stroke-width="3" fill="none"/>
    <!-- 칸 1 -->
    <text x="${b.logo ? 236 : 110}" y="196" font-family="${F}" font-weight="700" font-size="40" fill="#fff" letter-spacing="1">${esc(b.name)}</text>
    <text x="110" y="420" font-family="${F}" font-weight="700" font-size="40" fill="${b.accent}">${esc(b.kicker)}</text>
    <text font-family="${F}" font-weight="700" font-size="${b.title.length > 2 ? 96 : 104}" fill="#fff" letter-spacing="-3">${b.title.map((t, i) => `<tspan x="104" y="${(b.title.length > 2 ? 540 : 560) + i * (b.title.length > 2 ? 118 : 130)}">${esc(t)}</tspan>`).join("")}</text>
    <text x="110" y="${b.title.length > 2 ? 900 : 860}" font-family="${F}" font-size="36" fill="#fff" fill-opacity="0.8">${esc(b.foot)}</text>
    <!-- 칸 2 -->
    <text x="${T + 110}" y="330" font-family="${F}" font-weight="700" font-size="50" fill="#fff">${esc(b.middleTitle)}</text>
    ${chips(T + 110, 400, b.middle, { fg: "#fff", bg: "rgba(255,255,255,0.12)", size: 40 })}
  </svg>`;
  const layers = [{ input: Buffer.from(svg) }];
  if (b.logo) layers.push({ input: await sharp(b.logo).resize(104, 104, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).composite([{ input: Buffer.from(`<svg width="104" height="104"><rect width="104" height="104" rx="24" fill="#fff"/></svg>`), blend: "dest-in" }]).png().toBuffer(), left: 110, top: 120 });
  // 칸 3
  const el = b.right.kind === "phone" ? await phone(b.right.src, 620) : b.right.kind === "stack" ? await stack(b.right.src, 820, 1060) : await photo(b.right.src, 820, 1060);
  const x = 2 * T + Math.round((T - el.w) / 2), y = Math.round((H - el.h) / 2);
  layers.push({ input: await shadow(el.w, el.h, 60), left: x - 80, top: y - 80 });
  layers.push({ input: el.buf, left: x, top: y });
  const full = await sharp({ create: { width: W, height: H, channels: 3, background: "#000" } }).composite(layers).png().toBuffer();
  const dir = path.join(OUT, key); fs.mkdirSync(dir, { recursive: true });
  for (let i = 0; i < 3; i++) await sharp(full).extract({ left: i * T, top: 0, width: T, height: H }).jpeg({ quality: 92, mozjpeg: true }).toFile(path.join(dir, `pin-${i + 1}.jpg`));
  // 미리보기: 프로필 격자처럼 3:4 로 가운데 잘라 칸 사이를 띄움
  const gw = Math.round(H * 3 / 4), gap = 8;
  const tiles = await Promise.all([0, 1, 2].map((i) => sharp(full).extract({ left: i * T + Math.round((T - gw) / 2), top: 0, width: gw, height: H }).toBuffer()));
  await sharp({ create: { width: gw * 3 + gap * 2, height: H, channels: 3, background: "#ffffff" } })
    .composite(tiles.map((t, i) => ({ input: t, left: i * (gw + gap), top: 0 }))).png().toBuffer().then((g) => sharp(g).resize(1600).jpeg({ quality: 86 }).toFile(path.join(dir, "preview-grid.jpg")));
  await sharp(full).resize(1600).jpeg({ quality: 86 }).toFile(path.join(dir, "preview-full.jpg"));
  console.log(key);
}

(async () => { for (const k of process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(BRANDS)) await build(k); })();
