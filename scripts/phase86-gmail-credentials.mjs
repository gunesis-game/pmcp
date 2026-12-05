const addressKey = 'PMCP_PHASE86_GMAIL_ADDRESS';
const passwordKey = 'PMCP_PHASE86_GMAIL_APP_PASSWORD';

export function normalizeGmailCredentials(mailbox, appPassword) {
  const password = typeof appPassword === 'string' ? appPassword.replace(/ /g, '') : '';
  if (typeof mailbox !== 'string' || !/^[a-z0-9]+(?:\.[a-z0-9]+)*@gmail\.com$/.test(mailbox) ||
      !/^[a-z]{16}$/.test(password)) {
    throw Error('phase86-mailbox-configuration-rejected');
  }
  return {mailbox, appPassword:password};
}

export function takeGmailCredentials(env) {
  const mailbox = env[addressKey];
  const appPassword = env[passwordKey];
  delete env[addressKey];
  delete env[passwordKey];
  return normalizeGmailCredentials(mailbox, appPassword);
}
