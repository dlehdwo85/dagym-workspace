// 대표 12/28 메일 문의 자동 가져오기 시험용 아주 작은 IMAP 서버(평문, 받은편지함 하나). imapflow 가 쓰는 명령만 흉내 낸다.
// 받은 명령은 state.commands 에 남겨 '읽기 전용(EXAMINE)·읽음 표시 안 함(BODY.PEEK)'을 확인할 수 있게 한다.
import net from 'node:net';

export function startFakeImap({ user = 'dagym-in@naver.test', pass = 'app-pass-1234', uidValidity = 7 } = {}) {
  const state = { messages: [], uidValidity, nextUid: 1, commands: [], logins: 0, failLogin: false };
  const add = (raw) => { const uid = state.nextUid++; state.messages.push({ uid, raw: Buffer.from(raw.replace(/\r?\n/g, '\r\n')), date: new Date() }); return uid; };
  const imapDate = (d) => { const m = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')[d.getUTCMonth()]; const p = (n) => String(n).padStart(2, '0');
    return `${p(d.getUTCDate())}-${m}-${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} +0000`; };
  const inSet = (set, uid, max) => set.split(',').some((part) => { const [a, b] = part.split(':'); const lo = a === '*' ? max : Number(a); const hi = b === undefined ? lo : b === '*' ? max : Number(b);
    return uid >= Math.min(lo, hi) && uid <= Math.max(lo, hi); });
  const unq = (s) => (s?.startsWith('"') ? s.slice(1, -1).replace(/\\(.)/g, '$1') : s);

  const server = net.createServer((sock) => {
    let buf = '';
    const w = (s) => sock.write(s + '\r\n');
    w('* OK [CAPABILITY IMAP4rev1] fake ready');
    sock.on('data', (d) => {
      buf += d.toString('latin1');
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        state.commands.push(line.replace(/^(\S+ LOGIN \S+) .*/i, '$1 ***'));
        const m = /^(\S+)\s+(UID\s+)?(\S+)\s*(.*)$/i.exec(line);
        if (!m) continue;
        const [, tag, uidPfx, cmdRaw, rest] = m; const cmd = cmdRaw.toUpperCase();
        const max = state.messages.at(-1)?.uid ?? 0;
        if (cmd === 'CAPABILITY') { w('* CAPABILITY IMAP4rev1'); w(`${tag} OK done`); }
        else if (cmd === 'LOGIN') {
          const args = rest.match(/"(?:[^"\\]|\\.)*"|\S+/g) ?? [];
          state.logins++;
          if (!state.failLogin && unq(args[0]) === user && unq(args[1]) === pass) w(`${tag} OK [CAPABILITY IMAP4rev1] logged in`);
          else w(`${tag} NO [AUTHENTICATIONFAILED] Invalid credentials`);
        }
        else if (cmd === 'NAMESPACE') { w('* NAMESPACE (("" "/")) NIL NIL'); w(`${tag} OK done`); }
        else if (cmd === 'LIST' || cmd === 'LSUB') { if (/""\s*$/.test(rest)) w('* LIST (\\Noselect) "/" ""'); else w('* LIST (\\HasNoChildren) "/" INBOX'); w(`${tag} OK done`); }
        else if (cmd === 'ID') { w('* ID NIL'); w(`${tag} OK done`); }
        else if (cmd === 'ENABLE' || cmd === 'NOOP' || cmd === 'CHECK') w(`${tag} OK done`);
        else if (cmd === 'SELECT' || cmd === 'EXAMINE') {
          w('* FLAGS (\\Seen \\Answered \\Flagged \\Deleted \\Draft)'); w(`* ${state.messages.length} EXISTS`); w('* 0 RECENT');
          w(`* OK [UIDVALIDITY ${state.uidValidity}] ok`); w(`* OK [UIDNEXT ${state.nextUid}] ok`);
          w(`${tag} OK [${cmd === 'EXAMINE' ? 'READ-ONLY' : 'READ-WRITE'}] done`);
        }
        else if (cmd === 'SEARCH') {
          let uids = state.messages.map((x) => x.uid);
          const r = /UID\s+(\S+)/i.exec(rest);
          if (r) { uids = uids.filter((u) => inSet(r[1], u, max)); if (!uids.length && max) uids = [max]; } // 'n:*' 은 없으면 마지막 메일을 돌려주는 IMAP 규칙
          w(`* SEARCH${uids.length ? ' ' + uids.join(' ') : ''}`); w(`${tag} OK done`);
        }
        else if (cmd === 'FETCH' && uidPfx) {
          const [set] = rest.split(' ');
          const partial = /BODY(?:\.PEEK)?\[\]<0\.(\d+)>/i.exec(rest);
          state.messages.forEach((msg, k) => {
            if (!inSet(set, msg.uid, max)) return;
            const body = partial ? msg.raw.subarray(0, Number(partial[1])) : msg.raw;
            sock.write(`* ${k + 1} FETCH (UID ${msg.uid} INTERNALDATE "${imapDate(msg.date)}"${/RFC822\.SIZE/i.test(rest) ? ` RFC822.SIZE ${msg.raw.length}` : ""} BODY[]${partial ? '<0>' : ''} {${body.length}}\r\n`);
            sock.write(body); sock.write(')\r\n');
          });
          w(`${tag} OK done`);
        }
        else if (cmd === 'LOGOUT') { w('* BYE bye'); w(`${tag} OK done`); sock.end(); }
        else w(`${tag} BAD unsupported`);
      }
    });
    sock.on('error', () => {});
  });
  return new Promise((res) => server.listen(0, '127.0.0.1', () => res({ server, port: server.address().port, state, add, close: () => new Promise((r) => server.close(r)) })));
}
