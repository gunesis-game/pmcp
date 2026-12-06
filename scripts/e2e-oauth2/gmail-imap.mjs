import {connect} from 'node:tls';

const host = 'imap.gmail.com';
const maxMessageBytes = 64 * 1024;
const maxResponseBytes = 2 * maxMessageBytes;
const uid = /^[1-9]\d{0,9}$/;

// The adapter uses one TLS connection and a read-only mailbox selection.
// The socket factory is injectable so tests can exercise the wire without Gmail.
export class GmailImap {
  #socket;
  #stream;
  #buffer = Buffer.alloc(0);
  #nextTag = 0;

  constructor(signal, openSocket = connect) {
    this.#socket = openSocket({
      host, port: 993, servername: host, rejectUnauthorized: true,
      minVersion: 'TLSv1.2', signal,
    });
    this.#stream = this.#socket[Symbol.asyncIterator]();
  }

  async #read(size) {
    for (;;) {
      const end = size ?? this.#buffer.indexOf('\r\n');
      if (end >= 0 && this.#buffer.length >= end) {
        const result = this.#buffer.subarray(0, end);
        this.#buffer = this.#buffer.subarray(end + (size === undefined ? 2 : 0));
        return result;
      }
      const {value, done} = await this.#stream.next();
      if (done || !Buffer.isBuffer(value) || this.#buffer.length + value.length > maxResponseBytes) {
        throw Error('e2e-oauth2-mailbox-response-rejected');
      }
      this.#buffer = Buffer.concat([this.#buffer, value]);
    }
  }

  async #command(command) {
    const tag = 'P' + ++this.#nextTag;
    this.#socket.write(tag + ' ' + command + '\r\n');
    const lines = [];
    const literals = [];
    let bytes = 0;
    for (;;) {
      const line = (await this.#read()).toString('ascii');
      bytes += line.length + 2;
      if (bytes > maxResponseBytes || lines.length >= 128) {
        throw Error('e2e-oauth2-mailbox-response-rejected');
      }
      if (line.startsWith(tag + ' OK ')) return {lines, literals, completion: line};
      if (line.startsWith(tag + ' ') || /^\* BYE(?: |$)/i.test(line)) {
        throw Error('e2e-oauth2-mailbox-command-rejected');
      }
      lines.push(line);
      const marker = /\{(\d+)\}$/.exec(line);
      if (marker) {
        const size = Number(marker[1]);
        bytes += size;
        if (size > maxMessageBytes || bytes > maxResponseBytes) {
          throw Error('e2e-oauth2-mailbox-response-rejected');
        }
        literals.push(await this.#read(size));
      }
    }
  }

  async examine(mailbox, appPassword) {
    const greeting = (await this.#read()).toString('ascii');
    if (!/^\* OK /i.test(greeting)) throw Error('e2e-oauth2-mailbox-greeting-rejected');
    await this.#command('LOGIN "' + mailbox + '" "' + appPassword + '"');
    const {lines, completion} = await this.#command('EXAMINE INBOX');
    const markers = name => lines.flatMap(line => {
      const match = new RegExp('^\\* OK \\[' + name + ' ([1-9]\\d{0,9})\\]', 'i').exec(line);
      return match ? [match[1]] : [];
    });
    const next = markers('UIDNEXT');
    const validity = markers('UIDVALIDITY');
    if (!/ OK \[READ-ONLY\]/i.test(completion) || next.length !== 1 || validity.length !== 1) {
      throw Error('e2e-oauth2-mailbox-selection-rejected');
    }
    return {next: Number(next[0]), validity: validity[0]};
  }

  async search({next, validity}) {
    // Reject a mailbox reset before using the watermark from EXAMINE.
    const state = await this.#command('STATUS INBOX (UIDVALIDITY)');
    const status = state.lines.filter(line => /^\* STATUS /i.test(line));
    if (status.length !== 1 || !new RegExp('^\\* STATUS (?:INBOX|"INBOX") \\(UIDVALIDITY ' +
      validity + '\\)$', 'i').test(status[0])) {
      throw Error('e2e-oauth2-mailbox-uidvalidity-changed');
    }
    const {lines} = await this.#command('UID SEARCH UID ' + next + ':*');
    const searches = lines.filter(line => /^\* SEARCH(?: |$)/i.test(line));
    if (searches.length !== 1) throw Error('e2e-oauth2-mailbox-search-rejected');
    const matches = searches[0].slice(8).trim().split(/ +/).filter(Boolean);
    if (matches.some(value => !uid.test(value) || Number(value) > 0xffffffff)) {
      throw Error('e2e-oauth2-mailbox-search-rejected');
    }
    // IMAP sequence-set ranges include the last UID if their lower end is above it.
    return matches.map(Number).filter(value => value >= next);
  }

  async fetchMessage(messageUid) {
    const {lines, literals} = await this.#command(
      'UID FETCH ' + messageUid + ' (UID BODY.PEEK[]<0.' + maxMessageBytes + '>)');
    const expected = new RegExp('^\\* [1-9]\\d* FETCH \\(UID ' + messageUid +
      ' BODY\\[\\]<0> \\{\\d+\\}$', 'i');
    const fetches = lines.filter(line => /^\* \d+ FETCH /i.test(line));
    if (literals.length !== 1 || fetches.length !== 1 || !expected.test(fetches[0]) ||
        literals[0].length >= maxMessageBytes) {
      throw Error('e2e-oauth2-mailbox-message-rejected');
    }
    return literals[0].toString('latin1');
  }

  close() {
    this.#socket.destroy();
  }
}
