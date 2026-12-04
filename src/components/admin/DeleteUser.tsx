'use client';
// #211 ①(데스크톱 12/05 · 대표 확정): [계정 삭제] 창 — 잘못 만든 계정을 지운다(남긴 자료 0일 때만, 대표·관리자만, 되돌릴 수 없음).
// 남긴 자료가 있으면 지우지 않고 항목·개수와 함께 [퇴사 처리]·[인수인계]로 안내한다.
// #215(대표 12/05): 퇴사자와 한 번도 들어오지 않은 초대 계정만 — 재직 중이면 서버가 '먼저 퇴사 처리'로 막는다.
import { useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { api } from '@/components/client';
import { Button, Modal, Skeleton, toast } from '@/components/ui';

type Check = { user: { id: string; name: string; email: string; status: string }; items: { key: string; label: string; count: number }[]; blockers: string[]; hint: string | null; canDelete: boolean };

export function DeleteUserModal({ userId, onClose, onDone, onLeave, onHandover }: { userId: string; onClose: () => void; onDone: () => void; onLeave: () => void; onHandover: () => void }) {
  // #213(데스크톱 12/05 작은 문제): 확인 내용은 창을 열 때 한 번만 부른다 — 화면 새로 고침 신호(삭제 직후 사용자 목록 갱신)에 다시 불러
  // 이미 지운 계정 주소를 부르면 404 콘솔 오류가 남았음
  const [data, setData] = useState<Check | null>(null); const [error, setError] = useState<Error | null>(null);
  useEffect(() => {
    let live = true;
    api<Check>(`/api/admin/users/${userId}/delete`).then((d) => { if (live) setData(d); }, (e: Error) => { if (live) setError(e); });
    return () => { live = false; };
  }, [userId]);
  const [ack, setAck] = useState(false); const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true);
    try { await api(`/api/admin/users/${userId}/delete`, { body: {} }); toast.ok(`${data?.user.name ?? ''} 계정을 삭제했습니다`); onDone(); }
    catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }
  const u = data?.user;
  return (
    <Modal open onClose={onClose} title={`계정 삭제 — ${u?.name ?? ''}`}>
      {error ? <p className="text-sm text-red-700">{error.message}</p> : !data ? <Skeleton rows={4} /> : (
        <div className="space-y-3 text-sm" data-testid="user-delete" data-can={data.canDelete ? '1' : '0'}>
          <p className="break-all text-ink-2">{u!.email}</p>
          {data.blockers.length > 0 ? (
            <ul className="space-y-1 rounded-input bg-slate-50 p-2.5 text-ink-2" data-testid="user-delete-blockers">{data.blockers.map((b) => <li key={b}>{b}</li>)}</ul>
          ) : !data.canDelete ? (<>
            <div className="space-y-1.5 rounded-input border border-amber-300 bg-amber-50 p-2.5 text-amber-900" role="alert" data-testid="user-delete-items">
              <p className="flex items-center gap-1.5 font-semibold"><AlertTriangle className="size-3.5 shrink-0" aria-hidden />{data.hint}</p>
              <ul className="space-y-0.5 text-xs">{data.items.map((i) => <li key={i.key} className="flex justify-between gap-3"><span>{i.label}</span><b>{i.count}</b></li>)}</ul>
              <p className="text-xs">계정 삭제는 퇴사 처리한 사람(또는 한 번도 들어오지 않은 초대 계정)만, 남긴 자료를 다 넘긴 뒤에 할 수 있습니다. 지우지 않고 퇴사자로 남겨 둘 수도 있습니다.</p>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={onClose}>닫기</Button>
              {u!.status === 'left'
                ? <Button onClick={onHandover} data-testid="user-delete-handover">인수인계</Button>
                : u!.status === 'active' && <Button onClick={onLeave} data-testid="user-delete-leave">퇴사 처리</Button>}
            </div>
          </>) : (<>
            <div className="space-y-1.5 rounded-input border border-red-300 bg-red-50 p-2.5 text-red-900" role="alert">
              <p className="flex items-center gap-1.5 font-semibold"><AlertTriangle className="size-3.5 shrink-0" aria-hidden />삭제하면 되돌릴 수 없습니다</p>
              <ul className="list-disc space-y-0.5 pl-5 text-xs">
                <li>이 계정으로 더 로그인할 수 없고, 로그인돼 있던 기기도 모두 로그아웃됩니다</li>
                <li>이메일이 비워져 같은 이메일로 다시 초대하거나 가입할 수 있습니다</li>
                <li>부서·팀·대화방·소셜 연결에서 빠지고 사용자 목록에서 사라집니다</li>
                <li>지난 업무·댓글 기록은 &lsquo;삭제된 계정&rsquo;으로 남습니다</li>
                {u!.status === 'left' && <li data-testid="user-delete-keep-note">퇴사자 목록(퇴사일·인수인계 기록)에서도 사라지고 복직·다시 들이기를 할 수 없습니다 — 남겨 두려면 지우지 마세요</li>}
              </ul>
            </div>
            <label className="flex items-center gap-2 font-medium"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} data-testid="user-delete-ack" />되돌릴 수 없다는 것을 확인했습니다</label>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={onClose}>취소</Button>
              <Button variant="danger" disabled={!ack || busy} onClick={() => void go()} data-testid="user-delete-go">계정 삭제</Button>
            </div>
          </>)}
        </div>
      )}
    </Modal>
  );
}
