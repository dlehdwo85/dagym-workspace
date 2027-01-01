import { H, LegalDoc, biz } from '@/components/Legal';
import { META_PRIVACY_PARAGRAPHS } from '@/components/legalMeta';
import { sttConfigured } from '@/lib/ai/stt';
export const metadata = { title: '개인정보 처리방침' };
export const dynamic = 'force-dynamic';

export default async function Privacy({ searchParams }: { searchParams: Promise<{ deletion?: string }> }) {
  const b = biz();
  const stt = sttConfigured(); // AI 동의(대표 11/19): 받는 곳은 지금 실제로 보내는 곳만
  const deletion = String((await searchParams).deletion ?? '').replace(/[^0-9a-f]/g, '').slice(0, 32); // Meta 데이터 삭제 콜백이 돌려준 확인 코드
  return (
    <LegalDoc title="개인정보 처리방침">
      <p>{b.name}(이하 “회사”)는 업무·일정 관리 서비스 “워크인”(웹·Android·iOS 앱, 이하 “서비스”)을 운영하며 「개인정보 보호법」에 따라 다음과 같이 개인정보를 처리합니다.</p>
      <H>1. 처리 목적</H>
      <p>회원 가입·본인 확인(이메일), 계정 관리, 업무·일정 배정과 협업, 알림 발송, 요금제 사전 신청 접수, 신청한 소개 메일·입찰 공고 메일 발송, 부정 이용 방지와 보안 감사 기록 유지.</p>
      <H>2. 처리 항목</H>
      <ul className="list-disc pl-5">
        <li>필수: 이름, 이메일, 비밀번호(복호화할 수 없는 해시로 저장), 회사(팀) 이름(팀으로 가입한 경우), 약관 동의 기록</li>
        <li>소셜 로그인(Google·카카오·네이버)으로 가입·연결한 경우: 해당 서비스의 회원 식별번호, 이메일, 이름(닉네임) — 비밀번호는 받지 않습니다</li>
        <li>선택(가입 시): 회사 인원 규모·업종, 유입 경로(광고 캠페인 이름 등 UTM)</li>
        <li>업무 메일·문자 보내기를 쓰는 경우: 받는 사람 이메일·전화번호, 메일 내용·첨부, 보낸 사람의 직급·휴대폰·업무 이메일(명함), 회사 메일 계정 정보(앱 비밀번호는 암호화 저장)</li>
        <li>결제(유료 요금제): 결제 수단 종류, 카드사·카드번호 일부(가림 처리), 결제 일시·금액 — 카드번호 전체는 저장하지 않습니다(결제대행사 보관)</li>
        <li>회사가 초대한 경우: 직책·소속·권한</li>
        <li>이용 중 생성: 업무·일정·댓글·메시지·첨부파일, 변경 이력</li>
        <li>자동 수집: 접속 기록(로그인 시각, IP, 기기 종류), 가입 시도 기록(남용 방지), 푸시 알림용 기기 토큰</li>
        <li>고객·거래처 연락처(회사 연락처): 회사가 업무 연락 목적으로 받은 이름·소속·직함·전화번호·이메일·메모 — 문의 접수, 메일·문자·견적서 발송, 직원의 직접 등록·파일 가져오기로 저장되며 같은 회사 직원만 봅니다. 고객이 삭제를 요청하면 회사 관리자가 지웁니다(휴지통 30일 뒤 완전 삭제)</li>
        <li>출퇴근 기록을 쓰는 경우(동의한 사람만): [출근]·[퇴근]을 누른 시각과 그 순간의 위치(위도·경도) — 회사가 등록한 현장 안인지 표시하는 데만 쓰고, 그 밖의 시간에는 위치를 받지 않습니다</li>
        <li>광고 효과 측정(선택 동의한 경우에만): 가입을 마친 순간 1회 Meta 픽셀·Google 태그(GA4·Google Ads)·네이버 프리미엄로그분석이 쿠키·기기 정보로 &ldquo;가입 완료&rdquo;를 기록합니다. 업무·일정 내용은 보내지 않으며, 동의하지 않으면 이 태그를 불러오지 않습니다.</li>
        <li>AI 기능 이용 시(AI 처리는 서비스의 핵심 기능 — 동의한 사람의 내용만): AI에게 쓴 글과 말한 내용, 붙인 파일·사진, 답에 필요한 업무·일정·자료 내용{stt ? ', 회의록을 만들 때의 회의 녹음' : ''}</li>
        <li>선택: Google Calendar 연동 시 Google 계정 이메일과 선택한 캘린더 일정(토큰은 암호화 저장), 마케팅 수신 동의</li>
        <li>현장 QR 신고(회원·방문자): 신고 내용·사진, 선택한 경우 회신용 이름·연락처 — 처리 완료 1년 뒤 파기</li>
        <li data-testid="privacy-branch">지점 운영 보고(회사가 켠 경우): 지점 관리자가 붙여 넣은 주간 보고 글, 올린 단체 대화 내보내기 파일의 메시지(보낸 사람 이름·시각·내용) — 전화번호·동호수·주민등록번호·계좌·카드·차량번호·이메일은 가린 뒤 저장하고 원본 파일은 저장하지 않습니다. 보고서를 제출하고 30일 뒤 근거 메시지와 붙여 넣은 글을 삭제합니다(제출하지 않은 대화는 120일 뒤 삭제)</li>
        <li data-testid="privacy-intro-mail">소개 메일·입찰 공고 아침 메일을 신청한 경우(회원이 아니어도): 이메일 주소, 접속 주소(IP), 동의 기록(소개 메일), 고른 지역·분야와 유입 경로·메일 열람 여부(입찰 공고 메일)</li>
      </ul>
      <H>3. 보유 기간</H>
      <p>탈퇴할 때까지 보유하고, 탈퇴하면 지체 없이 파기합니다(공간 삭제는 복구 기간 30일 후 파기). 다만 부정 이용 방지를 위한 가입 시도·접속 기록과 감사 기록은 1년, 관련 법령이 정한 기록은 그 기간 동안 보관합니다.</p>
      <p data-testid="privacy-intro-keep">소개 메일 신청 정보는 신청한 날부터 30일 뒤 지우고, 수신을 거부하면 바로 지웁니다(다시 보내지 않기 위해 알아볼 수 없게 바꾼 값과 처리 시각만 계속 보관). 입찰 공고 메일 구독 정보는 수신을 거부하면 30일 뒤 지웁니다.</p>
      <H>4. 제3자 제공</H>
      <p>법령에 근거가 있거나 이용자가 동의한 경우 외에는 제3자에게 제공하지 않습니다.</p>
      <H>5. 처리 위탁 · 국외 이전</H>
      <ul className="list-disc pl-5">
        <li data-testid="privacy-hosting">웹·API 서버·데이터베이스·파일 저장: Vercel Inc., Neon Inc., Cloudflare, Inc.(모두 미국 법인 — 서버는 싱가포르·아시아·태평양 지역, 아래 5-2) — 서비스 운영</li>
        <li>메일 발송: Resend(미국) — 가입 확인·알림 메일, 신청한 소개 메일·입찰 공고 메일, &ldquo;워크인 발송&rdquo; 업무 메일 / 회사가 연결한 메일 업체(네이버·다음·Google 등) — 회사 메일 계정으로 보내는 업무 메일</li>
        <li>결제: (주)나이스페이먼츠 — 카드·계좌이체·가상계좌 결제, 정기 결제(빌링)</li>
        <li>소셜 로그인: Google LLC, (주)카카오, 네이버(주) — 로그인·가입 시 본인 확인</li>
        <li>푸시 알림: Google(Firebase), Apple — 앱 알림</li>
        <li data-testid="privacy-alimtalk">카카오 알림톡·문자 발송(회사가 켠 경우): 솔라피(SOLAPI) — 받는 사람 전화번호와 보내는 내용</li>
        <li data-testid="privacy-meet">화상회의(회사가 켠 경우): LiveKit, Inc.(미국) — 회의 참가자의 이름과 회의 중 음성·영상·화면 공유 전송</li>
        <li data-testid="privacy-higgsfield">마케팅 영상·이미지 만들기(마케팅 공간을 쓰는 회사): Higgsfield AI(미국) — 영상·이미지를 만들 때 넣은 문구와 사진</li>
        <li data-testid="privacy-ai">AI 처리(서비스의 핵심 기능 · 국외 이전 — 동의한 사람의 내용만): Anthropic PBC(미국) — AI 기능을 쓸 때 AI에게 쓴 글·붙인 파일·답에 필요한 업무·일정·자료 내용(지점 운영 보고 초안을 만들 때는 가린 뒤의 보고 글·대화)을 전송합니다.{stt ? ' OpenAI(미국) — 회의 녹음을 글로 바꿀 때 녹음을 전송합니다.' : ''} 받는 회사의 이용 조건에 따라 그 회사 AI를 가르치는 데 쓰이지 않습니다. AI 처리는 서비스의 핵심 기능이라 가입할 때(이미 쓰던 분은 다음에 들어올 때) 동의를 받으며, 동의 철회는 탈퇴로 할 수 있습니다(<a href="/ai-notice" className="underline">AI 이용 안내</a>)</li>
      </ul>
      <p className="text-xs text-slate-500">위 목록의 국외 회사(메일·푸시·소셜 로그인·화상회의·AI 등): 이전 항목은 위 2번 항목 중 해당 기능 처리에 필요한 정보 · 이전 시기·방법: 그 기능을 쓸 때 네트워크로 전송(암호화) · 보유 기간: 위탁 계약 종료 또는 탈퇴 시까지.</p>
      <H>5-2. 국외 이전 — 서비스 서버(모든 이용자)</H>
      <ul className="list-disc pl-5" data-testid="privacy-transfer">
        <li>받는 자·지역·목적: <b>Vercel Inc.</b>(미국 법인, 개인정보 문의 privacy@vercel.com) — 웹·API 서버, <b>싱가포르</b>(sin1 · 메일 보내기·회사 메일 계정 연결·공공데이터 조회 일부는 서울 icn1에서 처리) · <b>Neon Inc.</b>(미국 법인, 개인정보 문의는 neon.com/privacy-policy 안내 창구) — 데이터베이스, <b>싱가포르</b>(AWS ap-southeast-1) · <b>Cloudflare, Inc.</b>(미국 법인, 개인정보 문의 privacyquestions@cloudflare.com) — 파일 저장소(R2), <b>아시아·태평양</b> 지역 — 서비스 제공을 위한 서버 운영·데이터 보관</li>
        <li>이전 항목: 위 2번의 계정·업무 자료(이름·이메일·업무·일정·댓글·메시지·연락처 등), 첨부·자료실 파일(Cloudflare), 출퇴근 좌표(앱에서 암호화해 저장)와 위치정보 이용·제공 사실 확인자료(Neon)</li>
        <li>이전 일시·방법: 서비스를 이용할 때마다 네트워크로 전송(HTTPS로 암호화)</li>
        <li>보유·이용 기간: 위 3번 보유 기간과 같습니다(탈퇴하면 지체 없이 파기 · 공간 삭제는 30일 후 파기 · 출퇴근 좌표 6개월 · 위치정보 이용·제공 사실 확인자료 1년). 위탁 계약이 끝나면 지체 없이 파기합니다.</li>
        <li>거부 방법과 불이익: 서비스는 이 서버에서만 운영되므로 이 국외 이전을 거부하려면 가입하지 않거나 탈퇴(설정 › 계정)하면 되며, 이 경우 서비스를 이용할 수 없습니다. 출퇴근 위치만 거부하려면 위치 이용에 동의하지 않거나 철회(설정 › 출퇴근 위치)하면 되고, 위치 없이 출퇴근 시각만 기록되며 다른 불이익은 없습니다.</li>
      </ul>
      <H>6. Google·YouTube 사용자 데이터</H>
      <p>Google Calendar 데이터는 사용자가 고른 캘린더를 워크인 캘린더와 동기화하는 목적으로만 쓰며, 광고·판매 등 다른 목적으로 쓰지 않습니다. 설정 화면에서 언제든 연결을 끊을 수 있습니다.</p>
      <div data-testid="privacy-google-youtube">
        <p>회사 관리자가 마케팅 › 연결 계정에서 YouTube 채널이나 Google Ads 계정을 연결한 경우(선택) 다음을 처리합니다.</p>
        <ul className="list-disc pl-5">
          <li>받는 데이터: 연결한 YouTube 채널 이름·채널 ID, 워크인이 올린 영상의 주소·ID와 공개 상태, Google Ads 광고 성과(노출·클릭·비용·전환)와 계정 상태(정지 여부), 연결 권한(토큰 — 암호화 저장)</li>
          <li>이용 목적: 회사가 승인한 콘텐츠를 그 회사의 YouTube 채널에 올리기, 게시 확인, 회사의 마케팅 성과 보고. 광고·판매·다른 회사 학습 등 다른 목적으로 쓰지 않고 다른 회사와 공유하지 않습니다.</li>
          <li>보관·삭제: 연결 계정에서 [끊기]를 누르면 저장된 권한(토큰)을 바로 삭제하고, Google Ads 계정을 끊으면 그 계정의 성과 기록도 함께 삭제합니다. 올린 영상 자체는 YouTube 채널에 남으며 YouTube 스튜디오에서 지울 수 있습니다. 회사 탈퇴·삭제 때 함께 파기합니다. Google 계정의 <a href="https://myaccount.google.com/permissions" className="underline" target="_blank" rel="noopener">보안 › 타사 연결</a>에서도 권한을 철회할 수 있습니다.</li>
          <li>워크인이 Google API에서 받은 정보를 사용하고 다른 앱으로 전송하는 것은 제한된 사용(Limited Use) 요건을 포함한 <a href="https://developers.google.com/terms/api-services-user-data-policy" className="underline" target="_blank" rel="noopener">Google API 서비스 사용자 데이터 정책</a>을 따릅니다.</li>
          <li>YouTube 기능을 쓰면 <a href="https://www.youtube.com/t/terms" className="underline" target="_blank" rel="noopener">YouTube 서비스 약관</a>에 동의하는 것으로 보며, Google의 개인정보 처리는 <a href="https://policies.google.com/privacy" className="underline" target="_blank" rel="noopener">Google 개인정보처리방침</a>을 따릅니다.</li>
        </ul>
      </div>
      {META_PRIVACY_PARAGRAPHS.length > 0 && <><H>6-2. Meta(페이스북·인스타그램) 연동 시 처리하는 정보</H>{META_PRIVACY_PARAGRAPHS.map((t, i) => <p key={i}>{t}</p>)}</>}
      <div id="data-deletion">
        {deletion && <p className="rounded bg-emerald-50 px-3 py-2 text-sm text-emerald-900" data-testid="deletion-status">Meta 연동 데이터 삭제 요청을 처리했습니다. 확인 코드: <b>{deletion}</b> — 해당 계정으로 연결된 페이지·인스타그램 연결 정보와 토큰을 삭제했습니다.</p>}
      </div>
      <H>7. 정보주체의 권리</H>
      <p>이용자는 설정 화면에서 본인 정보를 열람·정정하고, 데이터를 내려받거나 탈퇴할 수 있습니다. 처리정지·삭제 요청은 아래 연락처로도 할 수 있습니다.</p>
      <H>8. 안전성 확보 조치</H>
      <p>비밀번호 해시 저장, 외부 연동 토큰 암호화, 전 구간 HTTPS, 공간(회사)별 데이터 분리와 서버 권한 검사, 접근 기록 보관, 2단계 인증 제공.</p>
      <H>9. 위치정보</H>
      <p data-testid="privacy-location">회사가 출퇴근 기록을 켜고 본인이 동의한 경우에만, [출근]·[퇴근]을 누르는 그 순간의 위치(위도·경도)를 받아 회사가 등록한 현장 안에서 눌렀는지 표시하는 데 씁니다(위 2번). 그 밖의 시간에는 위치를 받지 않고 계속 위치를 따라가지 않습니다. 소속 회사의 출퇴근 관리자에게는 근무지 안/밖과 근무지 이름이 보입니다. 좌표는 앱에서 암호화해 싱가포르 지역 데이터베이스에 저장하고(위 5-2) 6개월 뒤 파기하며, 동의를 철회하면(설정 › 출퇴근 위치) 바로 파기합니다. 출퇴근 시각·근무지 안/밖 기록은 회사의 근태 관리 기록으로 보관되며 탈퇴·회사 삭제 때 함께 파기합니다. 자세한 내용은 <a href="/lbs-terms" className="underline">위치기반서비스 이용약관</a>을 따릅니다.</p>
      <H>10. 앱 접근 권한</H>
      <p>Android·iOS 앱은 아래 기능을 쓸 때만 권한을 요청합니다. 모두 선택 권한이며, 허용하지 않아도 나머지 기능은 쓸 수 있습니다. 휴대폰 설정에서 언제든 바꿀 수 있습니다.</p>
      <ul className="list-disc pl-5">
        <li>카메라: 업무 증빙 사진 촬영·첨부</li>
        <li>사진·파일(저장공간): 사진·문서를 업무·자료실에 첨부, 받은 파일 저장</li>
        <li>마이크·음성 인식: &ldquo;음성 업무 등록&rdquo;과 AI 비서 음성 입력(음성은 글자로 바꾸는 데만 쓰고 저장하지 않습니다)</li>
        <li>알림: 업무 배정·마감·일정·메시지 알림</li>
        <li>정확한 알람(예약 알림, Android): 마감·일정 미리 알림을 정한 시각에 울리기</li>
      </ul>
      <H>11. 계정 삭제</H>
      <p>앱·웹의 설정 → 계정 → 회원 탈퇴(회사 계정은 &ldquo;계정 삭제 요청&rdquo;)에서 삭제할 수 있고, 로그인할 수 없으면 <a href="/account-deletion" className="underline">계정 삭제 안내</a> 페이지에서 요청할 수 있습니다.</p>
      <H>12. 개인정보 보호책임자</H>
      <p>{b.officer} · 전화 {b.phone} · 이메일 {b.privacyEmail}</p>
      <H>부칙</H>
      <p data-testid="privacy-revised">이 방침은 2026년 12월 31일 개정·시행합니다(1·2·3·5번 — 소개 메일·입찰 공고 메일 신청자의 처리 항목·보유 기간·발송 위탁을 적음). 직전: 2026년 12월 13일 개정(6번 Google·YouTube 사용자 데이터 — YouTube 게시·Google Ads 성과 연결 시 처리 항목·목적·삭제를 적음), 2026년 11월 25일 개정(5-2 국외 이전 — 서버 지역·받는 자·항목·보유 기간·거부 방법을 자세히 적음, 9번 출퇴근 좌표 암호화 저장).</p>
    </LegalDoc>
  );
}
