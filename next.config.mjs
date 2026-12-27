import { readdirSync } from 'node:fs';
/** 로컬 10/22: 이 빌드가 기대하는 마지막 마이그레이션 — /api/health 가 DB 와 비교해 '마이그레이션 밀림'을 알린다(빌드 때 DB 장애로 건너뛴 경우) */
const LATEST_MIGRATION = readdirSync(new URL('./db/migrations', import.meta.url)).filter((f) => f.endsWith('.sql')).sort().at(-1) ?? '';
/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  // V14 21번: 화면이 자기 빌드 커밋을 알아야 새 배포를 감지할 수 있다
  env: { NEXT_PUBLIC_BUILD_COMMIT: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? process.env.BUILD_COMMIT ?? '', LATEST_MIGRATION },
  serverExternalPackages: ['postgres', 'web-push', 'pdfjs-dist', 'sharp', 'imapflow', 'mailparser'], // sharp: 피드 일관성 이미지 통계(next 동봉)
  // V19 견적서 PDF 한글 글꼴(assets/fonts)을 서버 함수 번들에 포함
  // 로컬 10/21 #133: pdfjs 의 fake worker(pdf.worker.mjs)는 동적 import 라 서버리스 번들 추적에서 빠져 운영 PDF 추출이 전부 실패했음 → 명시 포함
  // #454 영상 합성: ffmpeg 정적 빌드(약 80MB)는 합성 함수에만 싣는다(다른 함수 크기·콜드 스타트에 영향 없게)
  outputFileTracingIncludes: { '/api/**': ['./assets/fonts/**', './node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs'], '/api/marketing/studio/render': ['./node_modules/ffmpeg-static/ffmpeg'] }, // V14 32: PDF 글자 추출(Node legacy 빌드, 번들하지 않음)
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-Frame-Options', value: 'DENY' },
          // 12/21 보안 강화: 다른 사이트가 <base>·<object> 로 화면을 바꿔치기하지 못하게(틀 막기는 위 X-Frame-Options 그대로 — frame-ancestors 를 넣으면 그쪽이 우선돼 바뀜)
          { key: 'Content-Security-Policy', value: "base-uri 'self'; object-src 'none'; upgrade-insecure-requests" },
          // 카메라·마이크(회의)·위치(출퇴근)는 우리 화면에서만, 그 밖 기기 기능은 막음
          { key: 'Permissions-Policy', value: 'camera=(self), microphone=(self), geolocation=(self), payment=(), usb=(), serial=(), bluetooth=(), browsing-topics=()' },
        ],
      },
      { source: '/sw.js', headers: [{ key: 'Cache-Control', value: 'no-cache' }, { key: 'Service-Worker-Allowed', value: '/' }] },
      { source: '/.well-known/(.*)', headers: [{ key: 'Content-Type', value: 'application/json' }] },
      { source: '/apple-app-site-association', headers: [{ key: 'Content-Type', value: 'application/json' }] }, // iOS 앱 링크(루트에도)
    ];
  },
};
export default nextConfig;
