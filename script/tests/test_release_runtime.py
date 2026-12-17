"""Actual runtime regressions; no deployment mutations."""
import importlib.util
import json
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch
import yaml
ROOT=Path(__file__).resolve().parents[2]
spec=importlib.util.spec_from_file_location('runtime_release',ROOT/'script/release/release.py')
r=importlib.util.module_from_spec(spec);spec.loader.exec_module(r)

class RuntimeTests(unittest.TestCase):
 def test_email_configuration_is_optional_and_mounted_only_on_api(self):
  services=yaml.safe_load((ROOT/'compose.release.yml').read_text(encoding='utf-8'))['services']
  private='${RELEASE_DIRECTORY}/private/'
  mount='/run/paperassist-email'
  files={'PAPERASSIST_SMTP_PASSWORD_FILE':mount+'/smtp-password',
         'PAPERASSIST_OTP_SECRET_FILE':mount+'/otp-secret'}
  self.assertEqual(services['api'].get('env_file'),[{'path':private+'email.env','required':False}])
  self.assertEqual(services['migration'].get('env_file'),[{'path':private+'session-migration.env','required':False}])
  for name,service in services.items():
   with self.subTest(service=name):
    env=service.get('environment',{})
    self.assertEqual({k:v for k,v in env.items() if k.startswith(('PAPERASSIST_SMTP_','PAPERASSIST_OTP_',
                     'PAPERASSIST_EMAIL_','PAPERASSIST_AUTH_LEGACY_'))}, files if name=='api' else {})
    self.assertEqual([v for v in service.get('volumes',[]) if private+'email' in str(v) or mount in str(v)],
                     [private+'email:'+mount+':ro'] if name=='api' else [])
    if name not in ('api','migration'):
     for path in ('email.env','session-migration.env'):
      self.assertNotIn(private+path,str(service.get('env_file',[])))
  self.assertEqual(services['api']['secrets'],['database-url','broker-url'])
  self.assertEqual(services['migration']['secrets'],['database-url','broker-url','migration-url'])
 def test_bio_receipts_are_optional_and_verified_before_composition(self):
  import hashlib
  with tempfile.TemporaryDirectory() as d:
   root=Path(d); context=root/'context';context.mkdir()
   candidate={'receipt':str(root/'candidate.json'),'image':'sha256:'+'1'*64}
   overlay=context/'compose.release.bio.yml'
   overlay.write_bytes((ROOT/overlay.name).read_bytes())
   base=context/'compose.release.yml';base.write_bytes(b'services: {}')
   entries=[dict(path=f.name,sha256=hashlib.sha256(f.read_bytes()).hexdigest(),bytes=f.stat().st_size) for f in [base,overlay]]
   (root/'source-manifest.json').write_text(json.dumps(entries))
   candidate['source_manifest_sha256']=r.sha(root/'source-manifest.json')
   state={'candidate':candidate,'directory':d,'project':'pa-release-bio'}
   with patch.object(r,'environment',return_value={}),patch.object(r,'docker') as docker:
    r.compose(state,['config'])
    self.assertNotIn(str(overlay),docker.call_args.args[0])
    receipts=root/'bio-runtime'; receipts.mkdir()
    raw=receipts/'bio-runtime.json'
    raw.write_text(json.dumps({'image_digest':candidate['image']}))
    binding=receipts/'release-binding.json'
    with self.assertRaises(ValueError):r.compose(state,['config'])
    binding.write_text('[]')
    with self.assertRaises(ValueError):r.compose(state,['config'])
    binding.write_text(json.dumps(dict(image_digest='sha256:'+'0'*64,receipts={raw.name:r.sha(raw)})))
    with self.assertRaises(ValueError):r.compose(state,['config'])
    binding.write_text(json.dumps(dict(image_digest=candidate['image'],receipts={raw.name:r.sha(raw)})))
    r.compose(state,['config'])
    self.assertIn(str(overlay),docker.call_args.args[0])
    raw.write_text(json.dumps({'image_digest':'sha256:'+'0'*64}))
    with self.assertRaises(ValueError):r.compose(state,['config'])
    binding.write_text(json.dumps(dict(image_digest=candidate['image'],receipts={raw.name:r.sha(raw)})))
    with self.assertRaises(ValueError):r.compose(state,['config'])
    raw.write_text('[]')
    binding.write_text(json.dumps(dict(image_digest=candidate['image'],receipts={raw.name:r.sha(raw)})))
    with self.assertRaises(ValueError):r.compose(state,['config'])
    raw.write_text(json.dumps({'image_digest':candidate['image']}))
    binding.write_text(json.dumps(dict(image_digest=candidate['image'],receipts={raw.name:r.sha(raw)})))
    unlisted=receipts/'single-cell-runtime.json';unlisted.write_text('{}')
    with self.assertRaises(ValueError):r.compose(state,['config'])
    unlisted.unlink()
    overlay.write_bytes(b'changed')
    with self.assertRaises(ValueError):r.compose(state,['config'])
    overlay.unlink()
    with self.assertRaises(ValueError):r.compose(state,['config'])
 def test_legacy_candidate_with_bio_receipts_uses_only_its_frozen_base(self):
  with tempfile.TemporaryDirectory() as d:
   root=Path(d);context=root/'context';context.mkdir();(root/'bio-runtime').mkdir()
   base=context/'compose.release.yml';base.write_bytes(b'services: {}')
   manifest=root/'source-manifest.json'
   manifest.write_text(json.dumps([dict(path=base.name,bytes=base.stat().st_size,sha256=r.sha(base))]))
   candidate={'receipt':str(root/'candidate.json'),'source_manifest_sha256':r.sha(manifest)}
   state={'candidate':candidate,'directory':d,'project':'pa-release-legacy'}
   with patch.object(r,'environment',return_value={}),patch.object(r,'docker') as docker:
    for stray_file in (False,True):
     if stray_file:(context/'compose.release.bio.yml').write_text('unlisted')
     r.compose(state,['config'])
     self.assertEqual(docker.call_args.args[0],['compose','--project-name',state['project'],'--file',str(base),'config'])
 def test_bio_mounts_are_local_and_worker_staging_is_persistent(self):
  cfg=yaml.safe_load((ROOT/'compose.release.bio.yml').read_text())
  self.assertEqual(set(cfg['services']),{'api','worker'})
  for service in cfg['services'].values():
   mount=service['volumes'][0]
   self.assertEqual(mount['source'],'${RELEASE_DIRECTORY}/bio-runtime')
   self.assertTrue(mount['read_only'])
   self.assertFalse(mount['bind']['create_host_path'])
   for name in ('BIO_RUNTIME','SINGLE_CELL_RUNTIME','BIO_INSIGHTS_RUNTIME','BIO_TABULAR_RUNTIME','BULK_MODEL_RUNTIME','BULK_DISPLAY_RUNTIME'):
    self.assertTrue(service['environment']['PAPERASSIST_'+name+'_MANIFEST'].startswith(mount['target']+'/'))
  for volume in ('bio-staging','bio-insights-staging'):
   self.assertIn(volume,cfg['volumes'])
   self.assertIn(f'{volume}:/{volume}',cfg['services']['worker']['volumes'])
 def test_renderer_address_matches_existing_transport_allowlist(self):
  c=yaml.safe_load((ROOT/'compose.release.yml').read_text())
  self.assertEqual(c['services']['worker']['environment']['PAPERASSIST_PDF_RENDERER_URL'],'http://pdf-renderer:8080')
  self.assertIn('pdf-renderer',c['services']['renderer']['networks']['private']['aliases'])
 def test_release_research_staging_is_persistent_and_worker_only(self):
  c=yaml.safe_load((ROOT/'compose.release.yml').read_text())
  worker=c['services']['worker']
  self.assertEqual(worker['environment'].get('PAPERASSIST_RESEARCH_STAGING_DIR'),'/research-staging')
  self.assertIn('research-staging:/research-staging',worker['volumes'])
  self.assertTrue(worker['read_only'])
  self.assertIn('research-staging',c['volumes'])
  self.assertFalse(c['volumes']['research-staging'])
  for name,service in c['services'].items():
   if name!='worker':
    self.assertNotIn('PAPERASSIST_RESEARCH_STAGING_DIR',service.get('environment',{}))
    self.assertNotIn('research-staging:/research-staging',service.get('volumes',[]))
 def test_fresh_research_staging_name_collision_is_rejected(self):
  def docker(args,**kw):return 'pa-release-fresh_research-staging' if args[:2]==['volume','ls'] else ''
  with patch.object(r,'docker',side_effect=docker):
   with self.assertRaisesRegex(ValueError,'target'):r.named_resources('pa-release-fresh',fresh=True)
 def test_api_front_network_and_verified_https_health(self):
  c=yaml.safe_load((ROOT/'compose.release.yml').read_text())
  self.assertFalse(c['networks'].get('front',{}).get('internal',True))
  self.assertTrue(c['networks']['private']['internal'])
  self.assertEqual(set(c['services']['api']['networks']),{'private','front'})
  health=' '.join(c['services']['api']['healthcheck']['test'])
  self.assertIn('ssl.create_default_context',health);self.assertIn('/run/tls/ca.pem',health)
  self.assertIn('https://127.0.0.1:8443/api/v1/health',health)
  self.assertNotIn('CERT_NONE',health)
  for name,service in c['services'].items():
   if name!='api':
    self.assertEqual(set(service['networks']),{'private'});self.assertNotIn('ports',service)
 def test_fresh_front_name_collision_is_rejected(self):
  def docker(args,**kw):return 'pa-release-fresh_front' if args[:2]==['network','ls'] else ''
  with patch.object(r,'docker',side_effect=docker):
   with self.assertRaisesRegex(ValueError,'target'):r.named_resources('pa-release-fresh',fresh=True)
 def test_network_internal_flag_is_checked(self):
  for suffix,internal in [('private',False),('front',True)]:
   name='pa-release-one_'+suffix
   row={'Name':name,'Internal':internal,'Labels':{'com.docker.compose.project':'pa-release-one','com.docker.compose.network':suffix}}
   def docker(args,**kw):
    if args[:2]==['network','ls']:return name
    if args[:2]==['network','inspect']:return json.dumps([row])
    return ''
   with self.subTest(suffix=suffix),patch.object(r,'docker',side_effect=docker):
    with self.assertRaisesRegex(ValueError,'isolation'):r.named_resources('pa-release-one')
 def test_front_network_is_api_only_and_private_is_internal(self):
  state={'project':'pa-release-one','namespace':'one'}
  network=lambda suffix,internal:{'Id':suffix,'Internal':internal,'Labels':{'com.docker.compose.project':state['project'],'com.docker.compose.network':suffix}}
  resources={state['project']+'_private':network('private',True),state['project']+'_front':network('front',False)}
  row={'Id':'api-id','Image':'image','Config':{'Labels':{'io.paperassist.release':'one','io.paperassist.workspace':str(ROOT),'com.docker.compose.service':'api'}},'State':{'Running':True},'NetworkSettings':{'Networks':{key:{'NetworkID':value['Id']} for key,value in resources.items()}}}
  with patch.object(r,'named_resources',return_value=resources),patch.object(r,'docker',side_effect=lambda args,**kw:'api-id' if args[0]=='ps' else json.dumps([row])):
   self.assertEqual(r.owned(state)[0]['service'],'api')
   row['Config']['Labels']['com.docker.compose.service']='worker'
   with self.assertRaisesRegex(ValueError,'network'):r.owned(state)
 def test_parallel_exact_probes_and_single_owned_observation(self):
  with tempfile.TemporaryDirectory() as d:
   p=Path(d);(p/'control').mkdir();start={'startup_id':'startup','observed_at':'2026-10-27T01:00:01+00:00'}
   (p/'control/worker-startup.json').write_text(json.dumps(start));(p/'control/status.json').write_text('{}')
   state={'namespace':'one','directory':d,'project':'pa-release-one','candidate':{'image':'image'}}
   rows=[{'id':key+'-id','service':key,'image':'image','state':{'Running':True,'StartedAt':'2026-10-27T01:00:00Z'}} for key in ['worker','dispatcher','broker','collector']]
   barrier=threading.Barrier(3);calls=[]
   def docker(args,**kw):
    calls.append(args)
    if args[0]=='exec':barrier.wait(timeout=2);return ''
    if args[0]=='ps':return 'worker-id'
    if args[0]=='inspect':return json.dumps([{'Id':'worker-id','Image':'image','State':rows[0]['state']}])
    raise AssertionError(args)
   with patch.object(r,'owned',return_value=rows) as owned,patch.object(r,'docker',side_effect=docker),patch.object(r,'compose',side_effect=AssertionError('probe must use inspected identity')),patch.object(r,'operator',return_value='{}') as operator:
    r.sample(state)
   self.assertEqual(owned.call_count,1)
   self.assertTrue(all(v['status']=='healthy' for v in r.read(p/'control/observations.json')['services'].values()))
   self.assertEqual(r.read(p/'control/observations.json')['worker_startup_id'],'startup')
   self.assertEqual(operator.call_args.kwargs['containers'],rows)
   self.assertEqual({c[1] for c in calls if c[0]=='exec'},{'worker-id','dispatcher-id','broker-id'})

if __name__=='__main__':unittest.main()
