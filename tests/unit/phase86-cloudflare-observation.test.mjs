import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHash} from 'node:crypto';
import {Phase86CloudflareObservation} from '../../scripts/phase86-cloudflare-observation.mjs';
import {issuer, redirect, resource} from '../fixtures/phase86-client-wire.mjs';

const account = '2c1e8817191be535196115848daf074b';
const appId = '39aed661-78a9-4f2f-a85c-52d46b12dfc3';
const pinId = '1b67510e-b05e-4ed2-9441-f73c2ff63163';
const audience = 'fc9642664e653cb483db0b6c5dcb4343007d1fcec7a359fc9a7d24b7812b91bc';
const approvedVersion = '11111111-2222-4333-8444-555555555555';
const deploymentId = '12121212-3434-4565-8787-909090909090';
const readToken = 'fixture-token-' + 'a'.repeat(32);
const email = 'phase86.fixture@gmail.com';
const callbacks = [
  'https://dash.cloudflare.com/' + account + '/one/access-controls/ai-controls/mcp-server/oauth-callback/pmcp',
  'https://oauth-callbacks.cloudflareaccess.com/cdn-cgi/access/outbound-oauth-callback', redirect,
];
const bind = (name, text) => ({type:'plain_text',name,text});
const workflowFingerprint = createHash('sha256').update(email).digest('hex');
const pmcpApp = {id:appId,type:'mcp'};

function fixture(change = () => {}, config = {approvedVersion}) {
  const data = {
    app:{id:appId,type:'mcp',aud:audience,allowed_idps:[pinId],
      policies:[{decision:'allow',reusable:true,precedence:1,include:[{email:{email}}],require:[],exclude:[]}],
      oauth_configuration:{enabled:true,dynamic_client_registration:{
        enabled:true,allowed_uris:callbacks,allow_any_on_localhost:false,allow_any_on_loopback:false,
      }}},
    provider:{id:pinId,type:'onetimepin'},
    deployment:{deployments:[{id:deploymentId,versions:[{version_id:approvedVersion,percentage:100}]}]},
    version:{id:approvedVersion,resources:{bindings:[
      bind('PMCP_ACCESS_ISSUER',issuer),bind('PMCP_ACCESS_AUDIENCE',audience),bind('PMCP_RESOURCE_URL',resource),
      bind('PMCP_FREE_TIER_VERIFIED','false'),
      {type:'secret_text',name:'UNRELATED_SECRET',text:'synthetic-value'},
    ]}},
    routes:{enabled:false,previews_enabled:false},
    apps:[pmcpApp,
      {id:'aaaaaaaa-0000-4000-8000-000000000001',type:'self_hosted',policies:[
        {decision:'allow',include:[{email:{email:'operator.fixture@gmail.com'}}]},
        {decision:'deny',include:[{everyone:{}}]},
        {decision:'non_identity',include:[{service_token:{token_id:'x'}}]}]},
      {id:'aaaaaaaa-0000-4000-8000-000000000002',type:'bookmark'}],
  };
  const root = 'https://api.cloudflare.com/client/v4/accounts/' + account;
  const endpoint = {
    ['/access/apps/' + appId]:'app',
    ['/access/identity_providers/' + pinId]:'provider',
    '/workers/scripts/pmcp/deployments':'deployment',
    '/workers/scripts/pmcp/subdomain':'routes',
    '/access/apps?per_page=1000':'apps',
  };
  const calls = [];
  const read = new Phase86CloudflareObservation({...config,readToken,workflowFingerprint}, async (url, options) => {
    assert.equal(options.method,'GET');
    assert.equal(options.redirect,'error');
    assert.equal(options.credentials,'omit');
    assert.equal(options.headers.Authorization,'Bearer ' + readToken);
    assert.ok(url.startsWith(root));
    const path = url.slice(root.length);
    const key = path === '/workers/scripts/pmcp/versions/' + data.version.id ? 'version' : endpoint[path];
    assert.ok(key);
    calls.push(key);
    change(data,key,calls);
    return Response.json({success:true,errors:[],result:data[key]});
  });
  return {read,calls};
}

test('Cloudflare observation exposes exact active state and a mailbox hash without raw provider data', async () => {
  const f = fixture();
  const result = await f.read.read(new AbortController().signal);
  assert.match(result.configurationDigest, /^[a-f0-9]{64}$/);
  delete result.configurationDigest;
  assert.deepEqual(result, {
    activeVersion:approvedVersion,activeTraffic:100,freeTierVerified:'false',
    securityGateClosed:true,activationGateClosed:true,
    managedOAuth:true,dynamicRegistration:true,allowAnyLocalhost:false,allowAnyLoopback:false,
    accountMembersOnly:false,identityProvider:'onetimepin',
    mailboxFingerprints:[workflowFingerprint],workflowExclusive:true,
    callbacks,workersDev:false,previewUrls:false,
  });
  assert.deepEqual(f.calls,['app','provider','deployment','routes','apps','version','deployment']);
});

test('Cloudflare observation refuses stale deployments, additional identities and ambiguous bindings', async () => {
  const changes = [
    d => { d.deployment.deployments[0].versions[0].version_id = deploymentId; },
    d => { d.app.allowed_idps.push(deploymentId); },
    d => { d.app.policies[0].include.push({everyone:{}}); },
    d => { d.app.policies[0].include.push({email:{email}}); },
    d => { d.app.policies[0].include = []; },
    d => { d.app.policies[0].include.push({email:{email:'Not An Email'}}); },
    d => { d.app.policies[0].include.push({email:{email:'operator@example.com'}}); },
    d => { d.app.policies[0].include.push({email:{email:'operator@googlemail.com'}}); },
    d => { d.provider.type = 'cloudflare'; },
    d => { d.version.resources.bindings.push(bind('PMCP_FREE_TIER_VERIFIED','true')); },
    d => { d.version.resources.bindings.find(b => b.name === 'PMCP_ACCESS_AUDIENCE').text = 'wrong'; },
    (d,key,calls) => {
      if (key === 'deployment' && calls.filter(call => call === 'deployment').length === 2) {
        d.deployment.deployments[0].id = approvedVersion;
      }
    },
  ];
  for (const change of changes) {
    const f = fixture(change);
    await assert.rejects(f.read.read(new AbortController().signal), {message:'phase86-observation-unavailable'});
  }
});

test('Cloudflare observation reports an open gate and every admitted mailbox', async () => {
  const other = 'operator.fixture@gmail.com';
  const f = fixture(data => {
    data.version.resources.bindings.find(item => item.name === 'PMCP_FREE_TIER_VERIFIED').text = 'true';
    data.app.policies[0].include.push({email:{email:other}});
  });
  const result = await f.read.read(new AbortController().signal);
  assert.equal(result.securityGateClosed,false);
  assert.equal(result.activationGateClosed,false);
  assert.deepEqual(result.mailboxFingerprints,
    [email, other].map(value => createHash('sha256').update(value).digest('hex')).sort());
});

test('Cloudflare observation bounds response data and sanitizes provider failures', async () => {
  for (const response of [
    () => Response.json({success:false,errors:[{message:readToken}]}, {status:403}),
    () => Response.json({success:true,errors:[],result:'x'.repeat(128 * 1024)}),
    () => Response.redirect('https://example.test/',302),
    () => { throw Error(readToken); },
  ]) {
    const read = new Phase86CloudflareObservation({approvedVersion,readToken}, async () => response());
    await assert.rejects(read.read(new AbortController().signal), {message:'phase86-observation-unavailable'});
  }
});

test('per-identity S1: any other application that may admit the workflow identity clears workflowExclusive', async () => {
  const other = {id:'bbbbbbbb-0000-4000-8000-000000000003',type:'self_hosted'};
  const admitting = [
    {...other,policies:[{decision:'allow',include:[{email:{email:'Phase86.Fix.ture+x@googlemail.com'}}]}]},
    {...other,policies:[{decision:'bypass',include:[{everyone:{}}]}]},
    {...other,policies:[{decision:'allow',include:[{email_domain:{domain:'gmail.com'}}]}]},
    {...other,policies:[{decision:'allow',include:[{group:{id:'g'}}]}]},
    {...other,policies:[{decision:'allow',include:[{email:{email:'operator.fixture@gmail.com'},everyone:{}}]}]},
    {...other,policies:[{decision:'allow'}]},
    {...other},
  ];
  for (const app of admitting) {
    const result = await fixture((d, key) => { if (key === 'apps') d.apps.push(app); }).read.read(new AbortController().signal);
    assert.equal(result.workflowExclusive,false,JSON.stringify(app));
  }
  // The workflow identity must be admitted by PMCP for exclusivity to hold.
  const absent = await fixture(d => { d.app.policies[0].include = [{email:{email:'operator.fixture@gmail.com'}}]; })
    .read.read(new AbortController().signal);
  assert.equal(absent.workflowExclusive,false);
});

test('per-identity S1: an application list it cannot account for is refused', async () => {
  for (const change of [
    d => { d.apps = d.apps.filter(app => app.id !== appId); },
    (d, key) => { if (key === 'apps') d.apps.push(pmcpApp); },
    d => { d.apps = Array.from({length:1000}, (_, i) => ({id:'x' + i,type:'bookmark'})); },
    d => { d.apps = {}; },
  ]) {
    await assert.rejects(fixture(change).read.read(new AbortController().signal), {message:'phase86-observation-unavailable'});
  }
  assert.throws(() => new Phase86CloudflareObservation({approvedVersion,readToken,workflowFingerprint:'A'.repeat(64)}),
    {message:'phase86-observation-configuration-rejected'});
});

test('the snapshot reader reports whichever version is active, with its deployment time', async () => {
  const later = '99999999-2222-4333-8444-555555555555';
  const f = fixture(d => {
    d.deployment.deployments[0].versions[0].version_id = later;
    d.deployment.deployments[0].created_on = '2026-12-05T10:00:00.123456Z';
    d.version.id = later;
  }, {snapshot:true});
  const result = await f.read.read(new AbortController().signal);
  assert.equal(result.activeVersion,later);
  assert.equal(result.deployedOn,'2026-12-05T10:00:00.123456Z');
  assert.equal(result.workflowExclusive,true);
  // The same state is refused by a reader approved for another version.
  await assert.rejects(fixture(d => {
    d.deployment.deployments[0].versions[0].version_id = later;
    d.version.id = later;
  }).read.read(new AbortController().signal), {message:'phase86-observation-unavailable'});
  // A timestamp that is not plain UTC is left out rather than shown.
  const odd = await fixture(d => { d.deployment.deployments[0].created_on = '<b>soon</b>'; }, {snapshot:true})
    .read.read(new AbortController().signal);
  assert.equal(odd.deployedOn,null);
  for (const config of [{snapshot:true,approvedVersion}, {snapshot:'yes'}, {}]) {
    assert.throws(() => new Phase86CloudflareObservation({...config,readToken}),
      {message:'phase86-observation-configuration-rejected'});
  }
});

test('the configuration digest ignores key order and changes with any policy or OAuth value', async () => {
  const read = change => fixture(change).read.read(new AbortController().signal).then(result => result.configurationDigest);
  const base = await read();
  assert.equal(await read(d => { d.app.oauth_configuration = Object.fromEntries(Object.entries(d.app.oauth_configuration).reverse()); }), base);
  assert.notEqual(await read(d => { d.app.oauth_configuration.extra = 1; }), base);
  assert.notEqual(await read(d => { d.app.policies[0].session_duration = '1h'; }), base);
});
