import {createHash} from 'node:crypto';
import {Duplex} from 'node:stream';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Phase86GmailPin} from '../../scripts/phase86-gmail-pin.mjs';

const mailbox = 'phase86.fixture@gmail.com';
const appPassword = 'aaaa bbbb cccc dddd';
const mailboxFingerprint = createHash('sha256').update(mailbox).digest('hex');
const subject = 'Cloudflare Access login code for pmcp.example.test';
const pin = '102938';

function message({
  to = mailbox, auth = 'dmarc=pass header.from=notify.cloudflare.com',
  title = subject, date = new Date().toUTCString(), code = pin, link = '',
} = {}) {
  return [
    'From: Cloudflare <noreply@notify.cloudflare.com>',
    'To: ' + to,
    'Delivered-To: ' + mailbox,
    'Authentication-Results: mx.google.com; ' + auth,
    'Subject: ' + title,
    'Date: ' + date,
    'Content-Type: multipart/alternative; boundary="test-part"',
    '',
    '--test-part',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: quoted-printable',
    '',
    'Paste this code into Cloudflare Access.',
    code,
    link,
    '--test-part',
    'Content-Type: text/html',
    '',
    '<p>Use your code</p>',
    '--test-part--',
    '',
  ].join('\r\n');
}

function harness({messages = new Map([[50, () => message()]]), searches = ['49 50'],
  validity = '7', login = 'OK', onSearch, block = false, request} = {}) {
  const commands = [];
  const controller = new AbortController();
  let connection;
  let search = 0;
  let requests = 0;
  const args = {
    mailbox, appPassword, mailboxFingerprint, subject, signal: controller.signal,
    requestCode: async (email, signal) => {
      assert.equal(email, mailbox);
      assert.equal(signal.aborted, false);
      assert.match(commands.at(-1), / EXAMINE INBOX$/);
      requests += 1;
      await request?.(signal);
    },
  };
  const options = {
    pollMs: 2, timeoutMs: 500,
    openSocket(options) {
      assert.equal(options.host, 'imap.gmail.com');
      assert.equal(options.servername, options.host);
      assert.equal(options.port, 993);
      assert.equal(options.rejectUnauthorized, true);
      connection = new Duplex({
        signal: options.signal,
        read() {},
        write(chunk, _encoding, next) {
          const wire = chunk.toString('ascii').trimEnd();
          commands.push(wire);
          const [tag, command] = wire.split(' ', 2);
          let reply = '';
          let status = 'OK';
          if (command === 'LOGIN') {
            assert.match(wire, /^P1 LOGIN "phase86\.fixture@gmail\.com" "aaaabbbbccccdddd"$/);
            status = login;
          } else if (command === 'EXAMINE') {
            reply = '* OK [UIDVALIDITY 7] Stable\r\n* OK [UIDNEXT 50] Predicted\r\n';
            status = 'OK [READ-ONLY]';
          } else if (command === 'STATUS') {
            reply = '* STATUS "INBOX" (UIDVALIDITY ' + validity + ')\r\n';
          } else if (wire.includes(' UID SEARCH ')) {
            assert.equal(requests, 1);
            assert.equal(wire.split(' UID SEARCH ')[1], 'UID 50:*');
            onSearch?.(controller);
            if (block) return next();
            reply = '* SEARCH ' + (searches[Math.min(search++, searches.length - 1)] ?? '') + '\r\n';
          } else {
            const match = / UID FETCH (\d+) \(UID BODY\.PEEK\[\]<0\.65536>\)$/.exec(wire);
            assert.ok(match);
            const raw = messages.get(Number(match[1]))();
            reply = '* 1 FETCH (UID ' + match[1] + ' BODY[]<0> {' +
              Buffer.byteLength(raw, 'latin1') + '}\r\n' + raw + ')\r\n';
          }
          const response = Buffer.from(reply + tag + ' ' + status + ' fixture-response\r\n', 'latin1');
          connection.push(response.subarray(0, 11));
          setImmediate(() => {
            if (!connection.destroyed) connection.push(response.subarray(11));
          });
          next();
        },
      });
      connection.push(Buffer.from('* OK synthetic mail server\r\n'));
      return connection;
    },
  };
  return {args, options, commands, controller, get requests() { return requests; },
    get closed() { return connection?.destroyed; }};
}

async function run(fixture) {
  return new Phase86GmailPin().request(fixture.args, fixture.options);
}

test('selects mailbox read-only, requests once after the watermark, and never fetches older UIDs', async () => {
  const fixture = harness({searches: ['49', '49 50']});
  assert.equal(await run(fixture), pin);
  assert.equal(fixture.requests, 1);
  assert.equal(fixture.closed, true);
  assert.deepEqual(fixture.commands.filter(command => command.includes('FETCH')),
    ['P7 UID FETCH 50 (UID BODY.PEEK[]<0.65536>)']);
});

test('skips stale and unrelated messages and requires aligned Gmail sender authentication', async () => {
  const fixture = harness({
    searches: ['50 51 52 53 54'],
    messages: new Map([
      [50, () => message({date: new Date(Date.now() - 3600_000).toUTCString()})],
      [51, () => message({to: 'other@gmail.com'})],
      [52, () => message({auth: 'dmarc=fail header.from=notify.cloudflare.com'})],
      [53, () => message({title: 'Cloudflare Access login code for other.example.test'})],
      [54, () => message({code: '=31=30=32=39=33=38'})],
    ]),
  });
  assert.equal(await run(fixture), pin);
  assert.equal(fixture.closed, true);
});

test('rejects multiple matching emails and distinct PINs within one authenticated email', async () => {
  const duplicate = harness({searches: ['50 51'],
    messages: new Map([[50, () => message()], [51, () => message()]])});
  const multiple = harness({messages: new Map([[50, () => message({code: pin + '\r\n111111'})]])});
  for (const fixture of [duplicate, multiple]) {
    await assert.rejects(run(fixture), {message: 'phase86-mailbox-authentication-failed'});
    assert.equal(fixture.closed, true);
    assert.equal(fixture.requests, 1);
  }
});

test('rejects the wrong mailbox fingerprint without opening a connection', async () => {
  const fixture = harness();
  fixture.args.mailboxFingerprint = '0'.repeat(64);
  await assert.rejects(run(fixture), {message: 'phase86-mailbox-configuration-rejected'});
  assert.equal(fixture.closed, undefined);
  assert.equal(fixture.requests, 0);
});

test('rejects changed UIDVALIDITY before searching and does not request a replacement code', async () => {
  const fixture = harness({validity: '8'});
  await assert.rejects(run(fixture), {message: 'phase86-mailbox-authentication-failed'});
  assert.equal(fixture.requests, 1);
  assert.equal(fixture.commands.some(command => command.includes('SEARCH')), false);
  assert.equal(fixture.closed, true);
});

test('does not request a PIN when login fails and drops secrets from errors', async () => {
  const rejected = harness({login: 'NO ' + appPassword});
  await assert.rejects(run(rejected), {message: 'phase86-mailbox-authentication-failed'});
  assert.equal(rejected.requests, 0);
  assert.equal(rejected.closed, true);

  const browser = harness({request: () => { throw Error(pin); }});
  await assert.rejects(run(browser), {message: 'phase86-mailbox-authentication-failed'});
  assert.equal(browser.closed, true);
});

test('cancellation interrupts a stalled IMAP response and closes the connection', async () => {
  const fixture = harness({block: true,
    onSearch: controller => setImmediate(() => controller.abort(Error(appPassword)))});
  await assert.rejects(run(fixture), {message: 'phase86-mailbox-deadline-exceeded'});
  assert.equal(fixture.requests, 1);
  assert.equal(fixture.closed, true);
});

test('the deadline bounds a stalled browser request', async () => {
  const fixture = harness({request: () => new Promise(() => {})});
  fixture.options.timeoutMs = 250;
  const holdLoop = setTimeout(() => {}, 1000);
  try {
    await assert.rejects(run(fixture), {message: 'phase86-mailbox-deadline-exceeded'});
    assert.equal(fixture.requests, 1);
    assert.equal(fixture.closed, true);
  } finally {
    clearTimeout(holdLoop);
  }
});

test('matches the browser nonce and code before picking an email', async () => {
  const origin = 'https://issuer.example';
  const callback = origin + '/cdn-cgi/access/callback';
  const fixture = harness({messages:new Map([
    [50, () => message({code:'123456', link:callback + '?nonce=3Dolder-request&code=3D123456'})],
    [51, () => message({link:callback + '?nonce=\r\n=3Dcurrent-request&code=3D' + pin + '&secret=3Dsynthetic-link-secret'})],
  ]), searches:['50 51']});
  fixture.args.correlateOrigin = origin;
  const submit = fixture.args.requestCode;
  fixture.args.requestCode = async (...args) => {
    await submit(...args);
    return 'current-request';
  };
  assert.equal(await new Phase86GmailPin().request(fixture.args, fixture.options), pin);
});
