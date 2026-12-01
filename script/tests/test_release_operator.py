import importlib.util
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]


class ReleaseTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        path = ROOT / 'script/release/release.py'
        if path.exists():
            spec = importlib.util.spec_from_file_location('release_operator', path)
            cls.release = importlib.util.module_from_spec(spec)
            sys.modules[spec.name] = cls.release
            spec.loader.exec_module(cls.release)

    def test_operator_exists(self):
        self.assertTrue((ROOT / 'script/release/release.py').is_file(), 'approved operator is missing')

    def test_publish_existing_restore_summary_without_backing_up_or_restoring(self):
        with tempfile.TemporaryDirectory() as temporary:
            source = Path(temporary) / 'prod'
            backup = source / 'backups' / 'one'
            backup.mkdir(parents=True)
            (source / 'control').mkdir()
            target = Path(temporary) / 'verified-restore'
            target.mkdir()
            manifest = backup / 'backup.json'
            restored = target / 'restore-receipt.json'
            self.release.atomic(manifest, dict(format_version=1, namespace='prod', database_schema='public',
                created_at='2026-11-30T01:09:19+00:00', database_sha256='a'*64, retention='retain_all',
                fingerprint={'tables': {'private_table': 'fingerprint'}, 'sequences': {'private_sequence': 2}},
                assets=[]))
            manifest_hash = self.release.sha(manifest)
            self.release.atomic(backup / 'backup.sha256', manifest_hash)
            self.release.atomic(restored, dict(source_namespace='prod', target_namespace=target.name,
                source_backup=str(backup), database_and_assets_verified=True))
            check = dict(source='prod', restored_namespace=target.name, backup=str(backup),
                restore_receipt=str(restored), archive_sha256='a'*64, manifest_sha256=manifest_hash,
                tables_verified=1, sequences_verified=1, asset_files=0, verified_at='2026-11-30T01:17:00+00:00')
            evidence = source / 'baseline-restore-verification.json'
            self.release.atomic(evidence, check)
            self.release.publish_recovery_status(evidence)
            path = source / 'control/recovery-status.json'
            summary = self.release.read(path)
            self.assertEqual(summary['backup']['sequence_count'], 1)
            self.assertEqual(summary['backup']['table_count'], 1)
            self.assertEqual(summary['backup']['asset_count'], 0)
            self.assertEqual(summary['restore']['finished_at'], check['verified_at'])
            self.assertNotIn('private_', path.read_text())
            self.release.atomic(evidence, {**check, 'manifest_sha256': '0'*64})
            with self.assertRaises(ValueError):
                self.release.publish_recovery_status(evidence)
            self.assertEqual(self.release.read(path), summary)

    def test_candidate_includes_both_pinned_scientific_locks_and_optional_compose(self):
        paths = self.release.source_files(ROOT)
        for name in ('requirements-bio.lock.txt', 'requirements-bio-insights.lock.txt'):
            self.assertIn(Path('backend', name), paths)
        self.assertIn(Path('compose.release.bio.yml'), paths)

    def test_science_lock_bytes_match_their_distinct_linux_release_formats(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            original = b'locked==1\r\n'
            for name, expected in [('requirements-bio.lock.txt', original),
                                   ('requirements-bio-insights.lock.txt', b'locked==1\n')]:
                source = root/name
                source.write_bytes(original)
                target = root/'snapshot'
                self.release.copy_candidate_source(source, target)
                self.assertEqual(target.read_bytes(), expected)
                self.assertEqual(source.read_bytes(), original)

    def test_namespace_rejects_escape_and_existing_target(self):
        if not hasattr(self, 'release'): self.skipTest('operator missing')
        for name in ['../original', '', 'public/foo', 'A', 'a'*33]:
            with self.assertRaises(ValueError): self.release.validate_namespace(name)
        with tempfile.TemporaryDirectory() as d, patch.object(self.release, 'RELEASES', Path(d)):
            (Path(d)/'existing').mkdir()
            with self.assertRaises(ValueError): self.release.new_directory('existing')

    def test_manifest_excludes_secret_runtime_files(self):
        if not hasattr(self, 'release'): self.skipTest('operator missing')
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            for name in ['backend/app/ok.py','backend/app/.env','backend/app/__pycache__/x.pyc','backend/data/private.txt','frontend/dist/index.html','backend/requirements.txt','backend/alembic.ini']:
                p=root/name; p.parent.mkdir(parents=True, exist_ok=True); p.write_text('x')
            paths=[p.as_posix() for p in self.release.source_files(root)]
            self.assertIn('backend/app/ok.py',paths)
            self.assertFalse(any('.env' in p or '__pycache__' in p or 'private' in p for p in paths))

    def test_candidate_retains_notice_index_and_original_bytes(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            original = b'Copyright example\r\n\xff\n'
            notice = root / 'third_party/python-linux/texts/example.txt'
            notice.parent.mkdir(parents=True)
            notice.write_bytes(original)
            (root / 'third_party/python-linux/index.json').write_text('{}')
            paths = self.release.source_files(root)
            self.assertIn(Path('third_party/python-linux/texts/example.txt'), paths)
            self.assertIn(Path('third_party/python-linux/index.json'), paths)
            self.assertEqual(notice.read_bytes(), original)
        dockerfile = (ROOT / 'infra/api/Dockerfile').read_text()
        self.assertIn('COPY third_party ./third_party', dockerfile)

    def test_maintenance_binding_and_atomic_replacement(self):
        if not hasattr(self, 'release'): self.skipTest('operator missing')
        with tempfile.TemporaryDirectory() as d:
            directory=Path(d); (directory/'control').mkdir()
            state={'namespace':'one','directory':str(directory)}
            self.release.maintenance(state,'maintenance')
            first=json.loads((directory/'control/maintenance.json').read_text())
            self.assertEqual(first['namespace'],'one')
            self.assertEqual(first['environment'],'production')
            first['namespace']='other'
            (directory/'control/maintenance.json').write_text(json.dumps(first))
            with self.assertRaises(ValueError): self.release.maintenance(state,'normal')

    def test_quiesce_orders_api_drain_workers_and_final_check(self):
        if not hasattr(self, 'release'): self.skipTest('operator missing')
        calls=[]
        state={}
        with patch.object(self.release,'maintenance',side_effect=lambda *a:calls.append('maintenance')), patch.object(self.release,'compose',side_effect=lambda s,a,**kw:calls.append(a) or ''), patch.object(self.release,'task_counts',side_effect=lambda s:calls.append('count') or {'queued':0,'running':0}), patch.object(self.release,'require_stopped',side_effect=lambda *a:calls.append('stopped')),patch.object(self.release,'stop_collector',side_effect=lambda *a:calls.append('collector-stopped')):
            self.release.quiesce(state)
        self.assertEqual(calls[0],'maintenance')
        self.assertEqual(calls[1],['stop','-t','120','api'])
        self.assertLess(calls.index('count'),calls.index(['stop','-t','120','dispatcher','worker']))
        self.assertEqual(calls[-2:],['count','collector-stopped'])

    def test_archive_manifest_rejects_traversal_and_changed_bytes(self):
        if not hasattr(self, 'release'): self.skipTest('operator missing')
        with tempfile.TemporaryDirectory() as d:
            root=Path(d); (root/'hidden').mkdir(); (root/'hidden/.intent').write_text('original')
            entries=self.release.file_manifest(root)
            self.release.validate_files(root,entries)
            (root/'hidden/.intent').write_text('changed')
            with self.assertRaises(ValueError): self.release.validate_files(root,entries)
            with self.assertRaises(ValueError): self.release.validate_files(root,[{'path':'../escape','bytes':0,'sha256':'0'*64}])

    def test_candidate_manifest_bound_to_actual_image_label(self):
        if not hasattr(self, 'release'): self.skipTest('operator missing')
        with tempfile.TemporaryDirectory() as d:
            root=Path(d); (root/'source-manifest.json').write_text('[]')
            value={'image':'sha256:'+'a'*64,'source_manifest_sha256':self.release.sha(root/'source-manifest.json')}
            (root/'candidate.json').write_text(json.dumps(value))
            with patch.object(self.release,'docker',return_value=json.dumps({'Id':value['image'],'Labels':{'io.paperassist.source-manifest':'wrong'}})):
                with self.assertRaisesRegex(ValueError,'manifest'): self.release.candidate(root/'candidate.json')

    def test_candidate_rejects_input_image_provenance_different_from_frozen_compose(self):
        r = self.release
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            context = root / 'context'
            context.mkdir()
            renderer = 'sha256:' + 'b' * 64
            images = {'base': r.BASE, 'renderer': renderer, 'postgres': r.BASE, 'broker': r.BASE}
            (context / 'compose.release.yml').write_text(f'services:\n  renderer:\n    image: {renderer}\n')
            r.atomic(context / 'input-images.json', images)
            r.atomic(root / 'source-manifest.json', r.file_manifest(context))
            value = {'receipt': str(root / 'candidate.json'), 'source_manifest_sha256': r.sha(root / 'source-manifest.json'),
                     'preflight': {'images': images}}
            self.assertEqual(r.candidate_compose(value), context / 'compose.release.yml')
            value['preflight'] = {'images': {**images, 'renderer': r.RENDERER}}
            with self.assertRaisesRegex(ValueError, 'input image'):
                r.candidate_compose(value)

    def test_preflight_rejects_tag_overrides_before_inspecting_docker(self):
        with patch.object(self.release, 'docker', side_effect=AssertionError('Docker must not see mutable overrides')):
            with self.assertRaisesRegex(ValueError, 'immutable full image ID'):
                self.release.preflight(Path('.'), renderer_image='renderer:local')

    def test_preflight_rejects_renderer_with_incompatible_default_service_configuration(self):
        r = self.release
        config = {'Entrypoint': None, 'Cmd': ['python', '/app/renderer.py'], 'WorkingDir': '/app', 'User': 'renderer'}
        for key, unsuitable in [('Entrypoint', ['/bin/sh']), ('Cmd', ['false']), ('WorkingDir', '/tmp'), ('User', 'root')]:
            def docker(args, **kwargs):
                if args[0] == 'info':
                    return json.dumps({'OSType': 'linux', 'NCPU': 4, 'MemTotal': 8 * 1024 ** 3})
                if args[:2] == ['image', 'inspect']:
                    if args[-1] == '{{.Id}}':
                        return args[2].split('@')[-1]
                    return json.dumps({**config, key: unsuitable})
                raise AssertionError('An incompatible image must be rejected before runtime probes')

            with self.subTest(key=key), patch.object(r, 'docker', side_effect=docker):
                with self.assertRaisesRegex(ValueError, 'Renderer service configuration'):
                    r.preflight(Path('.'))

    def test_preflight_rejects_base_with_incompatible_paperassist_identity(self):
        r = self.release

        def docker(args, **kwargs):
            if args[0] == 'info':
                return json.dumps({'OSType': 'linux', 'NCPU': 4, 'MemTotal': 8 * 1024 ** 3})
            if args[:2] == ['image', 'inspect']:
                if args[-1] == '{{.Id}}':
                    return args[2].split('@')[-1]
                return json.dumps({'Entrypoint': None, 'Cmd': ['python', '/app/renderer.py'], 'WorkingDir': '/app', 'User': 'renderer'})
            if r.BASE in args:
                return '10002:10002\n{"requirements":"exact-match"}'
            raise AssertionError('An incompatible base must be rejected before the renderer probe')

        with tempfile.TemporaryDirectory() as tmp, patch.object(r, 'docker', side_effect=docker), patch.object(r, 'FONTS', []):
            root = Path(tmp)
            index = root / 'frontend/dist/index.html'
            index.parent.mkdir(parents=True)
            index.touch()
            with patch.object(r, 'ROOT', root), self.assertRaisesRegex(ValueError, 'paperassist UID and GID'):
                r.preflight(root)

    def test_source_manifest_includes_operator_and_compose_contract(self):
        if not hasattr(self, 'release'): self.skipTest('operator missing')
        names=[p.as_posix() for p in self.release.source_files(ROOT)]
        self.assertIn('compose.release.yml',names)
        self.assertIn('script/release/release.py',names)
        self.assertIn('SKILLS/manifest.json',names)
        self.assertIn('SKILLS/citation-verification/references/evidence-scope.md',names)

    def test_skills_source_walk_includes_declared_resources_and_rejects_extra_files(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            package = root / 'SKILLS'
            resource = package / 'sample/references/data/rules.md'
            resource.parent.mkdir(parents=True)
            resource.write_text('approved', encoding='utf-8')
            self.release.atomic(package / 'manifest.json', {'skills': {'sample': {'files': {'references/data/rules.md': {}}}}})
            paths = self.release.source_files(root)
            self.assertIn(resource.relative_to(root), paths)
            (resource.parent / 'extra.md').write_text('extra', encoding='utf-8')
            with self.assertRaisesRegex(ValueError, 'match the manifest'):
                self.release.source_files(root)

if __name__=='__main__': unittest.main()
