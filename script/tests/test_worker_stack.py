"""The launcher cannot route a test Worker to development data or leak secrets."""
import json
from io import StringIO
import os
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from unittest.mock import patch
import subprocess

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'dev'))
import worker_stack


class WorkerStackTests(unittest.TestCase):
    def test_dispose_only_removes_owned_test_broker_and_keeps_host_execution_lock(self):
        project = 'pa-test-' + 'a' * 32
        stack = worker_stack.Stack(Path('.'), Path('.'), project, {})
        broker = project + '_broker-data'
        with patch.object(worker_stack, 'owned_containers') as owned, patch.object(worker_stack, 'compose') as compose, \
                patch.object(worker_stack, 'docker', return_value=broker + '\n') as docker:
            worker_stack.dispose_test_stack(stack)
            owned.assert_called_once_with(stack)
            compose.assert_called_once_with(stack, ['down', '--timeout', '45'], timeout=120)
            self.assertIn('label=com.docker.compose.project=' + project, docker.call_args_list[0].args[0])
            self.assertIn('label=com.docker.compose.volume=broker-data', docker.call_args_list[0].args[0])
            self.assertEqual(docker.call_args_list[1].args[0], ['volume', 'rm', broker])
            self.assertEqual(docker.call_count, 2)

    def test_dispose_ignores_missing_or_unrelated_volumes_and_rejects_development(self):
        with patch.object(worker_stack, 'owned_containers'), patch.object(worker_stack, 'compose') as compose, \
                patch.object(worker_stack, 'docker', side_effect=['', 'paperassist-worker-execution\n']) as docker:
            with self.assertRaises(ValueError):
                worker_stack.dispose_test_stack(worker_stack.Stack(Path('.'), Path('.'), 'paperassist-dev', {}))
            compose.assert_not_called()
            stack = worker_stack.Stack(Path('.'), Path('.'), 'pa-test-' + 'c' * 32, {})
            worker_stack.dispose_test_stack(stack)
            worker_stack.dispose_test_stack(stack)
            self.assertEqual(docker.call_count, 2)
            self.assertTrue(all(c.args[0][:2] == ['volume', 'ls'] for c in docker.call_args_list))

    def test_development_api_and_compose_use_the_same_loopback_word_service(self):
        from app.adapters import pdf_renderer
        from urllib.error import URLError
        with tempfile.TemporaryDirectory() as directory, patch.object(worker_stack, 'protect_directory'):
            root = Path(directory)
            for configured, port in [('', 8185), ('http://127.0.0.1:18271', 18271)]:
                values = dict(self.values(), PAPERASSIST_ENV='development', PAPERASSIST_PDF_RENDERER_URL=configured)
                stack = worker_stack.prepare(root, values)
                self.assertEqual(stack.environment.get('COMPOSE_PROFILES'), 'host-word-fields')
                self.assertEqual(stack.environment.get('PAPERASSIST_RENDERER_HOST_IP'), '127.0.0.1')
                self.assertEqual(stack.environment.get('PAPERASSIST_RENDERER_HOST_PORT'), str(port))
                with patch.object(pdf_renderer, 'local_config', return_value=values), patch.object(pdf_renderer, 'build_opener') as opener:
                    opener.return_value.open.side_effect = URLError('stopped')
                    with self.assertRaises(pdf_renderer.StorageError):
                        pdf_renderer.update_layout_fields(b'fixture')
                    self.assertEqual(opener.return_value.open.call_args.args[0].full_url, f'http://127.0.0.1:{port}/layout-cache')

    def test_empty_host_default_does_not_change_test_release_or_worker_transport(self):
        from app.adapters.pdf_renderer import renderer_base_url
        for mode in ('test', 'production'):
            self.assertEqual(renderer_base_url({'PAPERASSIST_ENV': mode}), 'http://pdf-renderer:8080')
        self.assertEqual(renderer_base_url({'PAPERASSIST_ENV': 'development',
                         'PAPERASSIST_PDF_RENDERER_URL': 'http://pdf-renderer:8080'}), 'http://pdf-renderer:8080')

    def test_host_configuration_never_publishes_a_lan_listener(self):
        with tempfile.TemporaryDirectory() as directory:
            with self.assertRaisesRegex(ValueError, 'loopback'):
                worker_stack.prepare(Path(directory), dict(self.values(), PAPERASSIST_PDF_RENDERER_URL='http://0.0.0.0:8185'))

    def test_isolated_stack_keeps_word_service_private_even_with_host_override(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(worker_stack, 'protect_directory'):
            root = Path(directory)
            ident = 'e' * 32
            values = dict(self.values(), PAPERASSIST_ENV='test', PAPERASSIST_DB_SCHEMA='pa_test_' + ident,
                          PAPERASSIST_PDF_RENDERER_URL='http://127.0.0.1:8185')
            stack = worker_stack.prepare(root, values, test_id=ident, assets=root/'isolated')
            self.assertEqual(stack.environment.get('COMPOSE_PROFILES'), '')
            import yaml
            base = yaml.safe_load((worker_stack.ROOT / 'compose.workers.yml').read_text(encoding='utf-8'))
            renderer = base['services']['pdf-renderer']
            self.assertNotIn('ports', renderer)
            self.assertEqual(renderer['networks'], ['pdf-internal'])
            self.assertTrue(base['networks']['pdf-internal']['internal'])
            bridge = base['services']['word-host']
            self.assertEqual(bridge['profiles'], ['host-word-fields'])
            self.assertEqual(bridge['ports'][0]['target'], 8080)
            self.assertEqual(bridge['ports'][0]['host_ip'], '${PAPERASSIST_RENDERER_HOST_IP:-127.0.0.1}')
            self.assertEqual(bridge['ports'][0]['published'], '${PAPERASSIST_RENDERER_HOST_PORT:-8185}')
            self.assertNotIn('secrets', bridge)
            self.assertNotIn('volumes', bridge)
            self.assertEqual(base['services']['worker']['environment']['PAPERASSIST_PDF_RENDERER_URL'], 'http://pdf-renderer:8080')

    def test_reader_model_flag_changes_worker_revision_and_is_disabled_for_test_stacks(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(worker_stack, 'protect_directory'):
            root = Path(directory); self.source_tree(root)
            with patch.object(worker_stack, 'ROOT', root):
                off = worker_stack.prepare(root, self.values())
                on = worker_stack.prepare(root, {**self.values(), 'PAPERASSIST_READER_REPORT_MODEL_ENABLED': '1'})
            self.assertEqual(off.environment['PAPERASSIST_READER_REPORT_MODEL_ENABLED'], '0')
            self.assertEqual(on.environment['PAPERASSIST_READER_REPORT_MODEL_ENABLED'], '1')
            self.assertNotEqual(off.environment['PAPERASSIST_WORKER_CONFIG_REVISION'], on.environment['PAPERASSIST_WORKER_CONFIG_REVISION'])
            ident = 'd' * 32
            isolated = worker_stack.prepare(root, {**self.values(), 'PAPERASSIST_READER_REPORT_MODEL_ENABLED': '1',
                'PAPERASSIST_ENV': 'test', 'PAPERASSIST_DB_SCHEMA': 'pa_test_' + ident}, test_id=ident, assets=root/'isolated')
            self.assertEqual(isolated.environment['PAPERASSIST_READER_REPORT_MODEL_ENABLED'], '0')

    def test_start_describes_preserved_word_fields_without_pdf_generation(self):
        stack = worker_stack.Stack(Path('.'), Path('.'), 'project', {})
        with patch.object(sys, 'argv', ['worker_stack.py', 'start']), \
                patch.object(worker_stack, 'load', return_value=stack), \
                patch('app.core.config.local_config', return_value={}), \
                patch.object(worker_stack, 'prepare', return_value=stack), \
                patch.object(worker_stack, 'start') as start, \
                patch('sys.stdout', new_callable=StringIO) as output:
            self.assertEqual(worker_stack.main(), 0)
        start.assert_called_once_with(stack)
        self.assertIn('Word field service', output.getvalue())
        self.assertNotIn('PDF renderer', output.getvalue())

    def source_tree(self, root):
        shutil.copytree(worker_stack.ROOT / 'SKILLS', root / 'SKILLS')
        for relative in ('backend/app/worker.py', 'backend/app/adapters/pdf_renderer_lock.json',
                         'backend/requirements.txt', '.dockerignore', 'infra/worker/Dockerfile',
                         'backend/requirements-bio.lock.txt', 'backend/requirements-bio-insights.lock.txt',
                         'infra/worker/runtime_probe.py', 'infra/pdf/Dockerfile',
                         'infra/pdf/renderer.py', 'infra/pdf/update_fields.py', 'compose.workers.yml'):
            path = root / relative
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(relative, encoding='utf-8')

    def test_changed_assets_are_applied_to_healthy_services(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(worker_stack, 'protect_directory'):
            root = Path(directory)
            self.source_tree(root)
            with patch.object(worker_stack, 'ROOT', root):
                first = worker_stack.prepare(root, {**self.values(), 'PAPERASSIST_DATA_DIR': str(root/'assets-a')})
                second = worker_stack.prepare(root, {**self.values(), 'PAPERASSIST_DATA_DIR': str(root/'assets-b')})
            revision = 'PAPERASSIST_WORKER_CONFIG_REVISION'
            (first.directory / 'applied-config-revision').write_text(first.environment[revision])
            healthy = [{'id': name, 'service': name, 'status': 'running', 'health': 'healthy'}
                       for name in ('worker', 'dispatcher', 'rabbitmq', 'pdf-renderer', 'word-host')]
            with patch.object(worker_stack, 'ensure_docker'), patch.object(worker_stack, 'owned_containers', return_value=healthy), \
                    patch.object(worker_stack, 'compose') as compose:
                worker_stack.start(second)
                self.assertTrue(any(call.args[1][0] == 'up' for call in compose.call_args_list))
                self.assertEqual((first.directory / 'applied-config-revision').read_text(), second.environment[revision])
                compose.reset_mock()
                worker_stack.start(second)
                compose.assert_not_called()

    def test_changed_staging_sources_are_applied_to_healthy_services(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(worker_stack, 'protect_directory'):
            root = Path(directory)
            self.source_tree(root)
            values = self.values()
            revision = 'PAPERASSIST_WORKER_CONFIG_REVISION'
            healthy = [{'id': name, 'service': name, 'status': 'running', 'health': 'healthy'}
                       for name in ('worker', 'dispatcher', 'rabbitmq', 'pdf-renderer', 'word-host')]
            with patch.object(worker_stack, 'ROOT', root), patch.object(worker_stack, 'ensure_docker'), \
                    patch.object(worker_stack, 'owned_containers', return_value=healthy), \
                    patch.object(worker_stack, 'compose') as compose:
                original = worker_stack.prepare(root, values)
                applied = original.directory / 'applied-config-revision'
                for prefix in ('PAPERASSIST_BIO_STAGING', 'PAPERASSIST_BIO_INSIGHTS_STAGING', 'PAPERASSIST_RESEARCH_STAGING'):
                    with self.subTest(mount=prefix):
                        applied.write_text(original.environment[revision], encoding='utf-8')
                        updated = root / 'updated-staging'
                        refreshed = worker_stack.prepare(root, {**values, prefix + '_DIR': str(updated)})
                        self.assertEqual(refreshed.environment[prefix + '_SOURCE'], str(updated.resolve()))
                        compose.reset_mock()
                        worker_stack.start(refreshed)
                        self.assertTrue(any(call.args[1][0] == 'up' for call in compose.call_args_list))
                        self.assertEqual(applied.read_text(encoding='utf-8'), refreshed.environment[revision])

    def test_worker_build_inputs_change_revision_but_python_cache_does_not(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(worker_stack, 'protect_directory'):
            root = Path(directory)
            self.source_tree(root)
            with patch.object(worker_stack, 'ROOT', root):
                revision = lambda: worker_stack.prepare(root, self.values()).environment['PAPERASSIST_WORKER_CONFIG_REVISION']
                previous = revision()
                for relative in ('backend/app/worker.py', 'backend/requirements.txt', '.dockerignore',
                                 'backend/requirements-bio.lock.txt', 'backend/requirements-bio-insights.lock.txt',
                                 'infra/worker/Dockerfile', 'infra/worker/runtime_probe.py'):
                    with self.subTest(relative=relative):
                        path = root / relative
                        path.write_text(path.read_text() + '\nchanged', encoding='utf-8')
                        changed = revision()
                        self.assertNotEqual(previous, changed)
                        previous = changed
                added = root / 'backend/app/new_module.py'
                added.write_text('new module', encoding='utf-8')
                self.assertNotEqual(previous, revision())
                added.unlink()
                self.assertEqual(previous, revision())
                cached = root / 'backend/app/__pycache__/worker.pyc'
                cached.parent.mkdir()
                cached.write_bytes(b'generated cache')
                self.assertEqual(previous, revision())
                from app.domain.runtime_skills.registry import SkillError, check_release, publish

                version = check_release(root / 'SKILLS').manifest.skills['statistical-reading'].version
                skill = root / 'SKILLS/statistical-reading/SKILL.md'
                text = skill.read_text(encoding='utf-8')
                skill.write_text(text + '\nAnother rule.\n', encoding='utf-8')
                with self.assertRaises(SkillError):
                    revision()
                major, minor, patch_version = map(int, version.split('.'))
                next_version = f'{major}.{minor}.{patch_version + 1}'
                skill.write_text(text.replace(f'version: "{version}"', f'version: "{next_version}"') + '\nAnother rule.\n', encoding='utf-8')
                publish(root / 'SKILLS')
                self.assertNotEqual(previous, revision())

    def test_skills_settings_are_applied_to_development_workers_and_off_in_isolated_stacks(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(worker_stack, 'protect_directory'):
            root = Path(directory)
            disabled = worker_stack.prepare(root, self.values())
            configured = dict(self.values(), PAPERASSIST_SKILL_WORKFLOWS='sci_narrative_review',
                              PAPERASSIST_SKILLS_MANIFEST_SHA256='a' * 64)
            enabled = worker_stack.prepare(root, configured)
            self.assertEqual(disabled.environment['PAPERASSIST_SKILL_WORKFLOWS'], '')
            self.assertEqual(enabled.environment['PAPERASSIST_SKILL_WORKFLOWS'], 'sci_narrative_review')
            self.assertEqual(enabled.environment['PAPERASSIST_SKILLS_MANIFEST_SHA256'], 'a' * 64)
            self.assertNotEqual(disabled.environment['PAPERASSIST_WORKER_CONFIG_REVISION'],
                                enabled.environment['PAPERASSIST_WORKER_CONFIG_REVISION'])
            ident = 'e' * 32
            isolated = worker_stack.prepare(root, dict(configured, PAPERASSIST_ENV='test',
                                            PAPERASSIST_DB_SCHEMA='pa_test_' + ident),
                                            test_id=ident, assets=root / 'isolated')
            self.assertEqual(isolated.environment['PAPERASSIST_SKILL_WORKFLOWS'], '')
            self.assertEqual(isolated.environment['PAPERASSIST_SKILLS_MANIFEST_SHA256'], '')

    def test_writing_live_switch_defaults_off_is_explicit_and_changes_worker_revision(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(worker_stack,'protect_directory'):
            root=Path(directory)
            first=worker_stack.prepare(root,self.values())
            enabled=worker_stack.prepare(root,{**self.values(),'PAPERASSIST_WRITING_LIVE_ENABLED':'1'})
            self.assertEqual(first.environment.get('PAPERASSIST_WRITING_LIVE_ENABLED'),'0')
            self.assertEqual(enabled.environment.get('PAPERASSIST_WRITING_LIVE_ENABLED'),'1')
            self.assertNotEqual(first.environment['PAPERASSIST_WORKER_CONFIG_REVISION'],enabled.environment['PAPERASSIST_WORKER_CONFIG_REVISION'])
            ident='e'*32
            test=worker_stack.prepare(root,{**self.values(),'PAPERASSIST_WRITING_LIVE_ENABLED':'1','PAPERASSIST_ENV':'test','PAPERASSIST_DB_SCHEMA':'pa_test_'+ident},test_id=ident,assets=root/'isolated')
            self.assertEqual(test.environment['PAPERASSIST_WRITING_LIVE_ENABLED'],'0')
            compose=(worker_stack.ROOT/'compose.workers.yml').read_text(encoding='utf-8')
            self.assertIn('PAPERASSIST_WRITING_LIVE_ENABLED: ${PAPERASSIST_WRITING_LIVE_ENABLED:-0}',compose)

    def test_evidence_review_requires_its_own_switch_in_both_api_and_worker(self):
        key = 'PAPERASSIST_LITERATURE_REVIEW_ENABLED'
        with tempfile.TemporaryDirectory() as directory, patch.object(worker_stack, 'protect_directory'):
            root = Path(directory)
            values = dict(self.values(), PAPERASSIST_WRITING_LIVE_ENABLED='1')
            off = worker_stack.prepare(root, values)
            on = worker_stack.prepare(root, {**values, key:'1'})
            self.assertEqual(off.environment[key], '0')
            self.assertEqual(on.environment[key], '1')
            self.assertNotEqual(off.environment['PAPERASSIST_WORKER_CONFIG_REVISION'], on.environment['PAPERASSIST_WORKER_CONFIG_REVISION'])
            ident = 'e' * 32
            isolated = worker_stack.prepare(root, {**values, key:'1', 'PAPERASSIST_ENV':'test',
                'PAPERASSIST_DB_SCHEMA':'pa_test_' + ident}, test_id=ident, assets=root / 'isolated')
            self.assertEqual(isolated.environment[key], '0')
            compose = (worker_stack.ROOT / 'compose.workers.yml').read_text(encoding='utf-8')
            self.assertIn(key + ': ${' + key + ':-0}', compose)

    def test_runtime_manifests_are_staged_and_mounted_for_linux_worker(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(worker_stack, 'protect_directory'):
            root = Path(directory)
            bio = root / 'bio-runtime.json'
            single = root / 'single-cell-runtime.json'
            bio.write_text('{"gate_status":"passed"}\n', encoding='utf-8')
            single.write_text('{"gate_status":"passed"}\n', encoding='utf-8')
            config = worker_stack.prepare(root, {**self.values(),
                'PAPERASSIST_BIO_RUNTIME_MANIFEST': str(bio),
                'PAPERASSIST_SINGLE_CELL_RUNTIME_MANIFEST': str(single)})
            self.assertEqual((config.directory / 'bio-runtime.json').read_text(encoding='utf-8'), bio.read_text(encoding='utf-8'))
            self.assertEqual((config.directory / 'single-cell-runtime.json').read_text(encoding='utf-8'), single.read_text(encoding='utf-8'))
            self.assertEqual(config.environment['PAPERASSIST_BIO_RUNTIME_MANIFEST'], '/run/paperassist/bio-runtime.json')
            self.assertEqual(config.environment['PAPERASSIST_SINGLE_CELL_RUNTIME_MANIFEST'], '/run/paperassist/single-cell-runtime.json')
            self.assertEqual(config.environment['PAPERASSIST_BIO_STAGING_DIR'], '/bio-staging')
            self.assertEqual(config.environment['PAPERASSIST_BIO_STAGING_SOURCE'], str((config.directory / 'bio-staging').resolve()))
            compose = (root / 'compose.workers.yml').read_text(encoding='utf-8') if (root / 'compose.workers.yml').exists() else (worker_stack.ROOT / 'compose.workers.yml').read_text(encoding='utf-8')
            self.assertIn('target: /run/paperassist/bio-runtime.json', compose)
            self.assertIn('target: /run/paperassist/single-cell-runtime.json', compose)
            self.assertIn('target: /bio-staging', compose)

    def test_bulk_insights_runtime_manifest_and_staging_are_staged_and_mounted(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(worker_stack, 'protect_directory'):
            root = Path(directory)
            insights = root / 'bio-insights-runtime.json'
            insights.write_text('{"gate_status":"passed"}\n', encoding='utf-8')
            bulk = root / 'bulk-model-runtime.json'
            bulk.write_text('{"profile":"bulk_model"}\n', encoding='utf-8')
            config = worker_stack.prepare(root, {**self.values(),
                'PAPERASSIST_BIO_INSIGHTS_RUNTIME_MANIFEST': str(insights),
                'PAPERASSIST_BULK_MODEL_RUNTIME_MANIFEST': str(bulk),
                'PAPERASSIST_BIO_INSIGHTS_STAGING_DIR': str(root / 'insights-staging')})
            self.assertEqual((config.directory / 'bio-insights-runtime.json').read_text(encoding='utf-8'), insights.read_text(encoding='utf-8'))
            self.assertEqual(config.environment['PAPERASSIST_BIO_INSIGHTS_RUNTIME_MANIFEST'], '/run/paperassist/bio-insights-runtime.json')
            self.assertEqual((config.directory / 'bulk-model-runtime.json').read_bytes(), bulk.read_bytes())
            self.assertEqual(config.environment['PAPERASSIST_BULK_MODEL_RUNTIME_MANIFEST'], '/run/paperassist/bulk-model-runtime.json')
            self.assertEqual(config.environment['PAPERASSIST_BIO_INSIGHTS_STAGING_DIR'], '/bio-insights-staging')
            self.assertEqual(config.environment['PAPERASSIST_BIO_INSIGHTS_STAGING_SOURCE'], str((root / 'insights-staging').resolve()))

    def test_changed_general_insights_receipt_applies_to_healthy_services(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(worker_stack, 'protect_directory'):
            root = Path(directory)
            self.source_tree(root)
            receipt = root / 'general-insights.json'
            values = {**self.values(), 'PAPERASSIST_BIO_INSIGHTS_RUNTIME_MANIFEST': str(receipt)}
            revision = 'PAPERASSIST_WORKER_CONFIG_REVISION'
            with patch.object(worker_stack, 'ROOT', root):
                receipt.write_text('{}\n', encoding='utf-8')
                original = worker_stack.prepare(root, values)
                applied = original.directory / 'applied-config-revision'
                applied.write_text(original.environment[revision], encoding='utf-8')
                receipt.write_text('{"status":"passed"}\n', encoding='utf-8')
                refreshed = worker_stack.prepare(root, values)

            healthy = [{'id': name, 'service': name, 'status': 'running', 'health': 'healthy'}
                       for name in ('worker', 'dispatcher', 'rabbitmq', 'pdf-renderer', 'word-host')]
            with patch.object(worker_stack, 'ensure_docker'), patch.object(worker_stack, 'owned_containers', return_value=healthy), \
                    patch.object(worker_stack, 'compose') as compose:
                worker_stack.start(refreshed)
                self.assertTrue(any(call.args[1][0] == 'up' for call in compose.call_args_list))
            self.assertEqual(applied.read_text(encoding='utf-8'), refreshed.environment[revision])

    def test_tabular_receipt_stages_and_updates_the_worker_revision(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(worker_stack, 'protect_directory'):
            root = Path(directory)
            receipt = root / 'tabular.json'
            receipt.write_text('{"profile":"tabular"}\n', encoding='utf-8')
            key = 'PAPERASSIST_BIO_TABULAR_RUNTIME_MANIFEST'
            revision = 'PAPERASSIST_WORKER_CONFIG_REVISION'
            default = worker_stack.prepare(root, self.values())
            self.assertEqual(default.environment[key], '')
            configured = worker_stack.prepare(root, {**self.values(), key: str(receipt)})
            self.assertEqual(configured.environment[key], '/run/paperassist/bio-tabular-runtime.json')
            self.assertEqual((configured.directory / 'bio-tabular-runtime.json').read_bytes(), receipt.read_bytes())
            self.assertNotEqual(default.environment[revision], configured.environment[revision])
            receipt.write_text('{}\n', encoding='utf-8')
            changed = worker_stack.prepare(root, {**self.values(), key: str(receipt)})
            self.assertNotEqual(configured.environment[revision], changed.environment[revision])
            self.assertIn('target: /run/paperassist/bio-tabular-runtime.json',
                          (worker_stack.ROOT / 'compose.workers.yml').read_text(encoding='utf-8'))
            compose = (worker_stack.ROOT / 'compose.workers.yml').read_text(encoding='utf-8')
            self.assertIn('target: /run/paperassist/bio-insights-runtime.json', compose)
            self.assertIn('target: /run/paperassist/bulk-model-runtime.json', compose)
            self.assertIn('target: /bio-insights-staging', compose)

    def test_worker_revision_tracks_both_single_cell_receipts_and_numerical_image(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(worker_stack, 'protect_directory'):
            root = Path(directory)
            values = self.values()
            revision = 'PAPERASSIST_WORKER_CONFIG_REVISION'
            previous = worker_stack.prepare(root, values).environment[revision]
            for kind in ('BIO', 'SINGLE_CELL'):
                receipt = root / f'{kind}.json'
                values[f'PAPERASSIST_{kind}_RUNTIME_MANIFEST'] = str(receipt)
                for version in (1, 2):
                    receipt.write_text(json.dumps({'version': version}), encoding='utf-8')
                    current = worker_stack.prepare(root, values).environment[revision]
                    self.assertNotEqual(previous, current, kind)
                    previous = current
            key = 'PAPERASSIST_DEV_NUMERICAL_IMAGE'
            configured = worker_stack.prepare(root, {**values, key: 'local-sc:verified'})
            self.assertEqual(configured.environment[key], 'local-sc:verified')
            self.assertNotEqual(previous, configured.environment[revision])

    def test_worker_image_declares_the_bio_insights_runtime(self):
        dockerfile = (worker_stack.ROOT / 'infra/worker/Dockerfile').read_text(encoding='utf-8')
        self.assertIn('backend/requirements-bio-insights.lock.txt', dockerfile)
        self.assertIn('/opt/paperassist-bio-insights', dockerfile)
        dockerignore = (worker_stack.ROOT / '.dockerignore').read_text(encoding='utf-8')
        self.assertIn('!backend/requirements-bio-insights.lock.txt', dockerignore)

    def test_field_update_script_changes_renderer_revision(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(worker_stack, 'protect_directory'):
            root = Path(directory)
            original = Path.read_bytes
            def changed(path):
                result = original(path)
                return result + b'\n# changed UNO' if path.name == 'update_fields.py' else result
            first = worker_stack.prepare(root, self.values())
            with patch.object(Path, 'read_bytes', changed):
                second = worker_stack.prepare(root, self.values())
            self.assertNotEqual(first.environment['PAPERASSIST_WORKER_CONFIG_REVISION'],
                                second.environment['PAPERASSIST_WORKER_CONFIG_REVISION'])

    def test_converter_fonts_path_is_explicit_and_service_is_stopped_with_stack(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(worker_stack, 'protect_directory'):
            root = Path(directory)
            fonts = root / 'fixed-fonts'
            stack = worker_stack.prepare(root, {**self.values(), 'PAPERASSIST_PDF_FONTS_DIR': str(fonts)})
            self.assertEqual(stack.environment['PAPERASSIST_PDF_FONTS'], str(fonts.resolve()))
            with patch.object(worker_stack, 'owned_containers', return_value=[
                {'id': 'pdf-owned', 'service': 'pdf-renderer', 'status': 'running'}]), \
                    patch.object(worker_stack, 'docker') as docker:
                worker_stack.stop(stack)
            self.assertEqual(docker.call_args.args[0], ['stop', '--time', '45', 'pdf-owned'])

    def test_font_directory_change_invalidates_running_stack_revision(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(worker_stack, 'protect_directory'):
            root = Path(directory)
            first = worker_stack.prepare(root, {**self.values(), 'PAPERASSIST_PDF_FONTS_DIR': str(root/'fonts-a')})
            second = worker_stack.prepare(root, {**self.values(), 'PAPERASSIST_PDF_FONTS_DIR': str(root/'fonts-b')})
            self.assertNotEqual(first.environment['PAPERASSIST_WORKER_CONFIG_REVISION'], second.environment['PAPERASSIST_WORKER_CONFIG_REVISION'])

    def test_ncbi_identity_is_private_and_test_stack_always_disables_it(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(worker_stack,'protect_directory'):
            root = Path(directory)
            values = {**self.values(),'PAPERASSIST_NCBI_ENABLED':'1','PAPERASSIST_NCBI_EMAIL':'private@example.invalid',
                      'PAPERASSIST_NCBI_API_KEY':'ncbi-secret-marker'}
            dev = worker_stack.prepare(root,values)
            bundle = json.loads((dev.directory/'ncbi-config').read_text())
            self.assertTrue(bundle['enabled'])
            self.assertEqual(bundle['api_key'],'ncbi-secret-marker')
            self.assertNotIn('ncbi-secret-marker',(dev.directory/'stack.json').read_text())
            self.assertNotIn('private@example.invalid',str(dev.environment))
            ident = 'd'*32
            test = worker_stack.prepare(root,{**values,'PAPERASSIST_ENV':'test','PAPERASSIST_DB_SCHEMA':'pa_test_'+ident},
                test_id=ident,assets=root/'isolated-assets')
            safe = json.loads((test.directory/'ncbi-config').read_text())
            self.assertEqual(safe,{'enabled':False,'tool':'PaperAssist','email':'','api_key':''})

    def test_acl_identity_accepts_utf8_localized_account_name(self):
        whoami = subprocess.CompletedProcess([], 0, '"用户","S-1-5-21-123"\r\n'.encode('utf-8'), b'')
        directory = Path('.')  # Use the host's path type before mocking the Windows ACL branch.
        with patch.object(worker_stack.os, 'name', 'nt'), patch.object(worker_stack.subprocess, 'run', return_value=whoami) as run:
            worker_stack.protect_directory(directory)
        self.assertIn('*S-1-5-21-123:(OI)(CI)F', run.call_args.args[0])

    def values(self):
        return {'PAPERASSIST_DATABASE_URL': 'postgresql://paperassist_runtime:p%40ss@localhost:5432/paperassist_system',
                'PAPERASSIST_TEST_DATABASE_URL': 'postgresql://paperassist_test_runtime:test@localhost:5432/paperassist_system_test',
                'OPENAI_API_KEY': 'model-secret-marker',
                'PAPERASSIST_MIGRATION_DATABASE_URL': 'migration-secret-marker'}

    def test_model_key_is_private_and_migration_secret_never_enters_bundle(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(worker_stack, 'protect_directory'):
            root = Path(directory)
            config = worker_stack.prepare(root, self.values())
            contents = '\n'.join(path.read_text() for path in config.directory.iterdir() if path.is_file())
            self.assertEqual((config.directory / 'model-api-key').read_text(), 'model-secret-marker')
            self.assertNotIn('migration-secret-marker', contents)
            self.assertEqual(config.environment['PAPERASSIST_TASK_QUEUE'], 'paperassist.word')
            database = (config.directory / 'database-url').read_text()
            self.assertIn('host.docker.internal', database)
            self.assertIn('p%40ss', database)
            public = (config.directory / 'stack.json').read_text()
            self.assertNotIn('p%40ss', public)
            self.assertNotIn('amqp://', public)
            self.assertNotIn('model-secret-marker', public)
            self.assertNotIn('model-secret-marker', str(config.environment))

    def test_restart_reuses_broker_credentials_and_storage(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(worker_stack, 'protect_directory'):
            root = Path(directory)
            first = worker_stack.prepare(root, self.values())
            password = (first.directory / 'broker-url').read_bytes()
            second = worker_stack.prepare(root, self.values())
            self.assertEqual(first.project, second.project)
            self.assertEqual(password, (second.directory / 'broker-url').read_bytes())

    def test_test_stack_requires_matching_uuid_schema_and_separate_assets(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(worker_stack, 'protect_directory'):
            root = Path(directory)
            test_id = 'a' * 32
            values = {**self.values(), 'PAPERASSIST_ENV': 'test', 'PAPERASSIST_DB_SCHEMA': 'pa_test_' + test_id}
            with self.assertRaises(ValueError):
                worker_stack.prepare(root, values, test_id=test_id, assets=root / 'backend' / 'data')
            with self.assertRaises(ValueError):
                worker_stack.prepare(root, {**values, 'PAPERASSIST_DB_SCHEMA': 'public'}, test_id=test_id,
                                     assets=root / 'test-data')
            config = worker_stack.prepare(root, values, test_id=test_id, assets=root / 'test-data')
            self.assertEqual(config.environment['PAPERASSIST_TASK_QUEUE'], 'paperassist.test.' + test_id)
            self.assertEqual(config.environment['PAPERASSIST_QUEUE_TEST_ALLOWED'], '1')
            self.assertNotEqual(config.project, worker_stack.prepare(root, self.values()).project)
            self.assertIn('paperassist_system_test', (config.directory / 'database-url').read_text())
            self.assertEqual((config.directory / 'model-api-key').read_text(), '')

    def test_prepared_key_rotation_changes_worker_config_revision(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(worker_stack, 'protect_directory'):
            root = Path(directory)
            self.source_tree(root)
            with patch.object(worker_stack, 'ROOT', root):
                first = worker_stack.prepare(root, self.values())
                again = worker_stack.prepare(root, self.values())
                changed = worker_stack.prepare(root, {**self.values(), 'OPENAI_API_KEY': 'changed-test-key'})
            key = 'PAPERASSIST_WORKER_CONFIG_REVISION'
            self.assertEqual(first.environment[key], again.environment[key])
            self.assertNotEqual(first.environment[key], changed.environment[key])

    def test_model_key_file_enforces_raw_byte_limit_before_trimming(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(worker_stack, 'protect_directory'):
            root = Path(directory)
            secret = root / 'test-key'
            for content in (b'a' * 8192 + b' ' + b'x', ('密' * 3000).encode('utf-8')):
                secret.write_bytes(content)
                with self.subTest(size=len(content)), self.assertRaises(ValueError):
                    worker_stack.prepare(root, {**self.values(), 'OPENAI_API_KEY_FILE': str(secret)})

    def test_healthy_services_apply_changed_configuration(self):
        with tempfile.TemporaryDirectory() as directory:
            stack = worker_stack.Stack(Path(directory), Path(directory), 'project',
                                       {'PAPERASSIST_WORKER_CONFIG_REVISION': 'new'})
            (stack.directory / 'applied-config-revision').write_text('old')
            before = [{'id': name, 'service': name, 'status': 'running', 'health': 'healthy'}
                      for name in ('worker', 'dispatcher', 'rabbitmq')]
            with patch.object(worker_stack, 'ensure_docker'), patch.object(worker_stack, 'owned_containers', return_value=before), \
                    patch.object(worker_stack, 'compose') as compose:
                worker_stack.start(stack)
            self.assertTrue(any(call.args[1][0] == 'up' for call in compose.call_args_list))
            self.assertEqual((stack.directory / 'applied-config-revision').read_text(), 'new')

    def test_test_stack_does_not_mount_custom_development_assets(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'backend').mkdir()
            (root / 'backend' / '.env').write_text('PAPERASSIST_DATA_DIR=research_data\n')
            test_id = 'b' * 32
            values = {**self.values(), 'PAPERASSIST_ENV': 'test', 'PAPERASSIST_DB_SCHEMA': 'pa_test_' + test_id,
                      'PAPERASSIST_DATA_DIR': str(root / 'temporary')}
            with self.assertRaises(ValueError):
                worker_stack.prepare(root, values, test_id=test_id, assets=root / 'backend' / 'research_data')

    def test_development_cannot_use_owner_or_remote_database(self):
        with tempfile.TemporaryDirectory() as directory:
            for url in ['postgresql://postgres:p@localhost/paperassist_system',
                        'postgresql://paperassist_runtime:p@elsewhere/paperassist_system',
                        'postgresql://paperassist_runtime:p@localhost/paperassist_system_test']:
                with self.subTest(url=url), self.assertRaises(ValueError):
                    worker_stack.prepare(Path(directory), {'PAPERASSIST_DATABASE_URL': url})

    def test_home_relative_assets_match_api_and_are_excluded_from_test_mounts(self):
        from app.core.config import get_data_dir
        with tempfile.TemporaryDirectory() as directory, patch.object(worker_stack, 'protect_directory'):
            root = Path(directory)
            try:
                relative = os.path.relpath(root / 'assets', Path.home())
            except ValueError:
                self.skipTest('Home and the temporary test directory are on different volumes.')
            value = '~/' + Path(relative).as_posix()
            values = {**self.values(), 'PAPERASSIST_DATA_DIR': value}
            with patch('app.core.config.local_config', return_value=values):
                api_assets = get_data_dir()
            stack = worker_stack.prepare(root, values)
            self.assertEqual(Path(stack.environment['PAPERASSIST_STACK_DATA']), api_assets)
            (root / 'backend').mkdir(exist_ok=True)
            (root / 'backend' / '.env').write_text('PAPERASSIST_DATA_DIR=' + value + '\n')
            test_id = 'c' * 32
            with self.assertRaises(ValueError):
                worker_stack.prepare(root, {**values, 'PAPERASSIST_ENV': 'test', 'PAPERASSIST_DB_SCHEMA': 'pa_test_' + test_id},
                                     test_id=test_id, assets=api_assets)

    def test_existing_stack_from_another_project_cannot_be_stopped(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(worker_stack, 'protect_directory'):
            root = Path(directory)
            config = worker_stack.prepare(root, self.values())
            data = json.loads((config.directory / 'stack.json').read_text())
            data['root'] = str(root / 'other')
            (config.directory / 'stack.json').write_text(json.dumps(data))
            with self.assertRaises(ValueError):
                worker_stack.load(root)

    def test_failed_start_keeps_previously_running_container(self):
        stack = worker_stack.Stack(Path('.'), Path('.'), 'project', {})
        before = [{'id': 'existing', 'service': 'rabbitmq', 'status': 'running', 'health': 'healthy'}]
        after = before + [{'id': 'new-worker', 'service': 'worker', 'status': 'running', 'health': 'starting'}]
        def compose(_stack, args, **kwargs):
            if args[0] == 'up':
                raise RuntimeError('test startup failure')
        with patch.object(worker_stack, 'ensure_docker'), patch.object(worker_stack, 'owned_containers', side_effect=[before, after]), \
                patch.object(worker_stack, 'compose', side_effect=compose), patch.object(worker_stack, 'docker') as docker:
            with self.assertRaises(RuntimeError):
                worker_stack.start(stack)
        self.assertEqual(docker.call_count, 1)
        self.assertEqual(docker.call_args.args[0][-1], 'new-worker')


if __name__ == '__main__':
    unittest.main()
