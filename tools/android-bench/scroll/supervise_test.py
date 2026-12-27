"""Offline tests of the supervisor. Use only fakes, no farm, device, process or real signal."""
import importlib.util
import json
from pathlib import Path
import signal
import unittest
from unittest.mock import Mock, patch

spec = importlib.util.spec_from_file_location('scroll_supervisor', Path(__file__).with_name('supervise.py'))
kit = importlib.util.module_from_spec(spec)
spec.loader.exec_module(kit)


class CleanupTest(unittest.TestCase):
    def setUp(self):
        self.job = kit.Job.__new__(kit.Job)  # Never read the farm configuration.
        self.job.group_stopped = True
        self.job.device_ready = self.job.connected = self.job.lease_requested = True
        self.job.session, self.job.id = 'job', 'lease'
        self.job.failures = []
        self.job.resources = Mock()
        self.job.folder = Path('fixture')
        self.job.verify_worker = Mock()
        self.job.agent = Mock()
        self.job.environment = Mock()
        self.job.release = Mock()
        self.job.verify_release = Mock()
        self.job.seal = {'hashes': {side: 'good' for side in kit.APPS}}

    def test_only_owned_packages_are_removed_even_if_the_first_digest_is_wrong(self):
        present = set(kit.APPS)
        removed = []
        self.job.present = lambda: present.copy()

        def receipt(path):
            side = path.name.split('-')[0]
            if side == 'plant':
                raise FileNotFoundError('no successful installation')
            return json.dumps(dict(session='job', lease='lease', id='com.bakenative.examples.brownfield.' + side,
                                   side=side, path='/data/app/' + side + '/base.apk', digest='good'))

        def command(*args, **kwargs):
            if args[1] == 'uninstall':
                side = args[2].split('.')[-1]
                removed.append(side)
                present.remove(side)
                return 'Success'
            if args[2] == 'pm':
                return '/data/app/' + args[-1].split('.')[-1] + '/base.apk'
            if args[2] == 'sha256sum':
                return 'different' if '/base/' in args[-1] else 'good'
            self.fail('unexpected command')

        with patch.object(Path, 'read_text', receipt), patch.object(kit, 'run', command):
            self.job.cleanup()
        self.assertEqual(removed, ['control', 'head'])
        self.assertEqual(self.job.verify_worker.call_count, 4)
        self.assertEqual(self.job.failures, ['package base', 'package plant'])
        self.job.verify_release.assert_called_once()

    def test_separate_deadlines_survive_exhausted_package_and_release_budgets(self):
        clock = [kit.END - 225]
        calls = []

        def exhaust(*args, **kwargs):
            self.assertGreater(kit.COMMAND_END, clock[0])
            calls.append(kit.COMMAND_END)
            clock[0] = kit.COMMAND_END
            raise TimeoutError()

        self.job.clean_app = self.job.environment = self.job.agent = exhaust
        self.job.release = self.job.verify_release = exhaust
        with patch.object(kit.time, 'monotonic', lambda: clock[0]):
            self.job.cleanup()
        self.assertEqual(len(calls), 9)
        self.assertEqual(len(self.job.failures), 9)
        self.assertEqual(calls[-4:], [kit.END - n for n in (85, 60, 32, 16)])

    def test_marker_failure_does_not_block_termination(self):
        self.job.owns_folder = True
        self.job.cancel = Mock()
        self.job.cancel.touch.side_effect = OSError('no space')
        proc = Mock(pid=100)
        proc.poll.return_value = None
        self.job.group_exists = Mock(return_value=False)
        with patch.object(kit.os, 'killpg') as terminate:
            self.job.interrupt()
            self.job.stop_driver(proc)
        terminate.assert_called_once_with(100, signal.SIGTERM)
        self.assertTrue(self.job.group_stopped)

    def test_a_live_driver_blocks_any_device_cleanup(self):
        self.job.group_stopped = False
        self.job.cleanup()
        self.job.verify_worker.assert_not_called()
        self.job.agent.assert_not_called()
        self.job.release.assert_not_called()
        self.assertTrue(self.job.failures)


if __name__ == '__main__':
    unittest.main()
