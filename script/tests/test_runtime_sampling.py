"""Local sampler tests. No Docker, database or developer configuration writes."""
import os
from pathlib import Path
import sys
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'dev'))
import runtime_sampling as sampler


class LocalSamplingTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.env = Path(temp.name) / '.env'
        self.original = b'\xef\xbb\xbf# local\r\nOTHER_SETTING=unchanged'
        self.env.write_bytes(self.original)
        self.enterContext(patch.object(sampler, 'ENV', self.env))
        self.enterContext(patch.object(sampler, 'CONTROL', Path(temp.name)))
        self.enterContext(patch.dict(os.environ, {}, clear=True))

    def test_only_remove_owned_settings_and_preserve_unrelated_edits(self):
        sampler.set_enabled(True)
        enabled = self.env.read_bytes()
        self.assertTrue(enabled.startswith(self.original))
        sampler.set_enabled(True)
        self.assertEqual(self.env.read_bytes(), enabled)
        with self.env.open('ab') as stream:
            stream.write(b'\r\nADDED=1\r\n')
        sampler.set_enabled(False)
        self.assertEqual(self.env.read_bytes(), self.original + b'\r\nADDED=1\r\n')

    def test_preserve_an_existing_control_directory(self):
        own = b'PAPERASSIST_RUNTIME_CONTROL_DIR=another-directory\n'
        self.env.write_bytes(own)
        with self.assertRaises(ValueError):
            sampler.set_enabled(True)
        self.assertEqual(self.env.read_bytes(), own)

    def test_refuse_non_local_and_production_databases(self):
        for environment, host in [('production', 'localhost'), ('development', 'remote.invalid')]:
            config = SimpleNamespace(environment=environment, url=SimpleNamespace(host=host))
            with patch.object(sampler.runtime, 'get_database_config', return_value=config), self.assertRaises(ValueError):
                sampler.require_local()

    def test_use_real_health_only_and_do_not_guess_worker_startup(self):
        rows = [dict(service='worker', status='running', health='healthy'),
                dict(service='rabbitmq', status='running', health='unhealthy'),
                dict(service='dispatcher', status='running', health='starting')]
        with patch.object(sampler, 'require_local'), patch.object(sampler.worker_stack, 'load', return_value=object()), \
             patch.object(sampler.worker_stack, 'owned_containers', return_value=rows), \
             patch.object(sampler.runtime, 'binding', return_value={}), patch.object(sampler.runtime, 'collect') as collect, \
             patch.object(sampler.runtime, 'write_status') as write:
            sampler.sample()
        observation = collect.call_args.args[0]
        self.assertEqual({k: v['status'] for k, v in observation['services'].items()},
                         {'worker': 'healthy', 'dispatcher': 'unknown', 'broker': 'unavailable'})
        self.assertIsNone(observation['worker_startup_id'])
        write.assert_called_once_with(collect.return_value)

    def test_never_enable_api_when_first_read_fails_or_maintenance_is_unknown(self):
        binding = dict(schema_version=1, namespace='dev', environment='development', database_schema='public')
        with patch.object(sampler, 'sample', side_effect=RuntimeError), \
             patch.object(sampler.runtime, 'binding', return_value=binding), \
             patch.object(sampler.runtime, 'maintenance_state', return_value={'mode': 'normal'}):
            with self.assertRaises(RuntimeError):
                sampler.start()
        self.assertEqual(self.env.read_bytes(), self.original)
        with patch.object(sampler.runtime, 'maintenance_state', return_value={'mode': 'unknown'}), \
             patch.object(sampler, 'sample') as sample, self.assertRaises(ValueError):
            sampler.start()
        sample.assert_not_called()
        self.assertEqual(self.env.read_bytes(), self.original)
